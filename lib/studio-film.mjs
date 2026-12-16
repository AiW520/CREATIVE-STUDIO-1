import {execFile} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {mkdtemp,rm,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';
import {pipeline} from 'node:stream/promises';
import {check,AppError} from './db.mjs';
import {canvasStaleIds,canvasJobs} from './studio-runs.mjs';
import {loadMedia} from './media.mjs';

const run=promisify(execFile);
let exporting=false;
export async function exportFilm(store,c,doc,res,mediaDir,requested,objectStorage=null){
 const timeline=doc.nodes.find(n=>n.type==='timeline'&&(!requested||n.id===requested));
 check(timeline,404,'没有可导出的时间线');
 const reviews=doc.edges.filter(e=>e.to===timeline.id).map(e=>doc.nodes.find(n=>n.id===e.from));
 check(reviews.length&&reviews.length<=12,400,'每次导出支持 1–12 个审核镜头');
 check(reviews.every(n=>n?.type==='review'&&n.locked&&n.assetId),409,'请先审核并锁定时间线上的每个镜头');
 const stale=new Set(canvasStaleIds(doc,canvasJobs(store,c)));
 const clips=reviews.sort((a,b)=>(Number(a.fields?.order)||Infinity)-(Number(b.fields?.order)||Infinity)||a.id.localeCompare(b.id)).map(n=>{
  const a=store.owned('assets',c.user_id,n.assetId);
  const source=doc.edges.filter(e=>e.to===n.id).find(e=>doc.nodes.find(n=>n.id===e.from)?.type==='video');
  const job=a.job_id&&store.owned('jobs',c.user_id,a.job_id);
  const p=job&&JSON.parse(job.params);
  check(a.project_id===c.project_id&&!a.deleted&&a.mime==='video/mp4'&&source&&p?.canvasId===c.id&&p?.nodeId===source.from,409,'审核结果必须是关联视频节点在当前项目的资产');
  // The approved asset ID pins the exact version regardless of newer candidates.
  const duration=Number(n.fields?.duration||0);
  check(Number.isFinite(duration)&&duration>=0&&duration<=60,400,'镜头裁剪时长应在 0–60 秒');
  return {asset:a,path:join(mediaDir,a.path),duration,stale:stale.has(source.from)};
 });
 check(!exporting,429,'已有成片正在导出');
 exporting=true;let dir;
 const stop=new AbortController();
 const onClose=()=>{if(!res.writableFinished)stop.abort();};
 res.on('close',onClose);
 try{
  dir=await mkdtemp(join(tmpdir(),'muse-film-'));
  for(const [i,clip] of clips.entries()){
   if(!clip.asset.path.startsWith('assets/'))continue;
   stop.signal.throwIfAborted();
   clip.path=join(dir,'clip-'+i+'.mp4');
   await writeFile(clip.path,await loadMedia(mediaDir,clip.asset,objectStorage),{mode:0o600});
  }
  const file=join(dir,'film.mp4');
  const args=['-nostdin','-hide_banner','-loglevel','error','-y','-filter_complex_threads','1'];
  for(const x of clips)args.push('-protocol_whitelist','file','-t',String(x.duration||60),'-threads','2','-i',x.path);
  const normalize=clips.map((_,i)=>'['+i+':v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p,setpts=PTS-STARTPTS[v'+i+']');
  const concat=clips.map((_,i)=>'[v'+i+']').join('')+'concat=n='+clips.length+':v=1:a=0[out]';
  args.push('-filter_complex',[...normalize,concat].join(';'),'-map','[out]','-an','-c:v','libx264','-threads','2','-preset','fast','-movflags','+faststart','-fs','314572800',file);
  try{await run(process.env.MUSE_FFMPEG||'ffmpeg',args,{signal:stop.signal,timeout:120000,maxBuffer:256000});}
  catch(e){throw new AppError(e.code==='ENOENT'?503:422,e.code==='ENOENT'?'FFmpeg 未安装或未配置':'成片合成失败，检查素材和裁剪时长');}
  const info=await stat(file);
  check(info.size>0&&info.size<314572800,422,'成片为空或超过 300 MB');
  res.writeHead(200,{'content-type':'video/mp4','content-length':info.size,'content-disposition':'attachment; filename="muse-film.mp4"','cache-control':'no-store'});
  await pipeline(createReadStream(file),res);
 }finally{res.off('close',onClose);exporting=false;if(dir)await rm(dir,{recursive:true,force:true});}
}
