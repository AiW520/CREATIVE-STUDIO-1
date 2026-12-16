import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {AppError,check} from './db.mjs';
import {loadMedia,withLocalMedia} from './media.mjs';

const run=promisify(execFile);
const mediaOptions={timeout:15000,maxBuffer:2*1024*1024,encoding:'buffer'};
const mov=['-v','error','-protocol_whitelist','file','-f','mov'];
export async function videoDuration(path){
 let meta;
 try{
  const {stdout}=await run(process.env.MUSE_FFPROBE||'ffprobe',[...mov,'-select_streams','v:0','-show_entries','stream=width,height,duration,codec_name','-of','json',path],mediaOptions);
  meta=JSON.parse(stdout.toString()).streams[0];
 }catch{throw new AppError(400,'视频读取失败，请检查 MP4 文件及服务端 FFprobe');}
 check(meta?.codec_name==='h264'&&meta.width*meta.height<=16777216,400,'请使用 H.264 编码的 MP4 视频');
 const seconds=Number(meta.duration);
 check(seconds>=2&&seconds<=15,400,'参考视频时长需为 2–15 秒');
 return seconds;
}

export function referenceAssets(store,uid,pid,ids,{max=4,video=true}={}){
 check(Array.isArray(ids)&&ids.length<=max&&new Set(ids).size===ids.length,400,'参考素材数量超限或重复');
 let size=0,videos=0;
 return ids.map(id=>{
  check(typeof id==='string'&&id.length>0&&id.length<=100,400,'参考素材编号无效');
  const asset=store.owned('assets',uid,id);
  check(asset.project_id===pid&&!asset.deleted,400,'素材已删除或不属于当前项目');
  if(asset.mime==='video/mp4'){
   check(video,400,'图片节点只接受图片参考，请将视频连到视频节点');
   check(++videos<=1,400,'一次最多使用一段参考视频');
  }else check(asset.mime.startsWith('image/'),400,'参考素材格式不支持');
  size+=asset.bytes;check(size<=30*1024*1024,413,'参考素材合计不能超过 30 MB');
  return asset;
 });
}

export function attachmentContext(doc,assets){
 const used=new Set(doc.nodes.map(n=>n.id));
 let i=0;
 return assets.map(a=>{
  const existing=doc.nodes.find(n=>n.type==='asset'&&n.assetId===a.id);
  if(!existing)do{i++;}while(used.has('ref-'+i));
  return {id:existing?.id||'ref-'+i,kind:a.mime.startsWith('video/')?'video':'image',name:a.name};
 });
}

// Binary data is only assembled in memory, never copied into history, jobs or canvas JSON.
export async function directorContent(dir,assets,refs,context,objectStorage=null){
 /** @type {Array<{type:string,text?:string,image_url?:{url:string}}>} */
 const content=[{type:'text',text:context}];
 for(const [index,a] of assets.entries())await withLocalMedia(dir,a,objectStorage,async path=>{
  const video=a.mime==='video/mp4';
  const seconds=video?await videoDuration(path):0;
  const times=video?[0,seconds*.33,seconds*.66,seconds*.94]:[0];
  content.push({type:'text',text:refs[index].id+(video?' 视频，按时间顺序的四帧，时长 '+seconds.toFixed(2)+' 秒':' 图片')});
  for(const time of times){
   try{
    const {stdout}=await run(process.env.MUSE_FFMPEG||'ffmpeg',[
     '-nostdin',...(video?[...mov,'-ss',String(time)]:['-v','error','-protocol_whitelist','file','-f','image2','-pattern_type','none']),
     '-threads','1','-i',path,'-frames:v','1','-vf','scale=896:896:force_original_aspect_ratio=decrease','-q:v','3','-f','image2pipe','-vcodec','mjpeg','pipe:1'
    ],mediaOptions);
    if(!stdout.length)throw Error();
    content.push({type:'image_url',image_url:{url:'data:image/jpeg;base64,'+stdout.toString('base64')}});
   }catch{throw new AppError(400,'无法提取图片或视频画面，请检查文件及服务端 FFmpeg');}
  }
 });
 return content;
}

export async function videoContent(dir,assets,clipReference='',objectStorage=null){
 const content=[];
 for(const a of assets){
  const video=a.mime==='video/mp4',type=video?'video_url':'image_url';
  check(!video||clipReference,400,'当前模型没有可用的视频参考地址');
  const url=video?clipReference:'data:'+a.mime+';base64,'+(await loadMedia(dir,a,objectStorage)).toString('base64');
  content.push({type,role:video?'reference_video':'reference_image',[type]:{url}});
 }
 return content;
}

// Only the server may bind an asset from this turn. The director can refer to its short ID.
export function withAttachments(doc,params,parsed){
 const operations=parsed.operations;
 const additions=[],links=[],descriptions=Array.isArray(parsed.references)?parsed.references:[];
 const created=operations.filter(op=>op.tool==='create_node').map(op=>op.node);
 // An explicit non-generating motion note must never become a paid video job.
 for(const n of created){
  if(n.type==='video'&&/不执行视频生成|仅作运镜笔记|仅作运镜参考，不生成/.test(n.text||'')){
   n.type='note';n.title='运镜笔记';
  }
 }
 const existing=new Set(doc.nodes.map(n=>n.id));
 const base=Math.max(48,...doc.nodes.map(n=>n.y+440));
 for(const [i,ref] of params.attachments.entries()){
  const info=descriptions.find(r=>r?.id===ref.id);
  if(!existing.has(ref.id)){
   const title=typeof info?.role==='string'&&info.role.trim()?info.role.slice(0,28):ref.kind==='video'?'视频参考':'图片参考';
   const text=typeof info?.description==='string'?info.description.slice(0,600):'';
   additions.push({tool:'create_node',node:{id:ref.id,type:'asset',title,text,assetId:params.assetIds[i],x:48,y:base+i*340,fields:{media:ref.kind}}});
  }
  // Explicit targets take precedence. No guessing connections on unrelated branches.
  const targets=Array.isArray(info?.targets)?info.targets:[];
  if(params.provider==='local'){
   for(const n of [...created,...doc.nodes.filter(n=>params.selected.includes(n.id))]){
    if(n.type==='video'||ref.kind==='image'&&['image','character','scene','style','prop','shot','costume'].includes(n.type))targets.push(n.id);
   }
  }
  for(const to of new Set(targets)){
   if([...doc.edges,...operations,...links].some(e=>e.from===ref.id&&e.to===to))continue;
   links.push({tool:'connect_nodes',from:ref.id,to});
  }
 }
 // Keep the reference column clear when adding a workflow below existing nodes, too.
 if(additions.length&&created.some(n=>additions.some(a=>Math.abs(n.x-a.node.x)<264&&Math.abs(n.y-a.node.y)<340))){
  const dx=Math.max(0,360-Math.min(...created.map(n=>n.x)));
  for(const n of created)n.x+=dx;
 }
 return {operations:[...additions,...operations,...links],trusted:new Set(additions)};
}

export async function validateAudio(path,mime){
 const format={'audio/mpeg':'mp3','audio/wav':'wav','audio/ogg':'ogg','audio/flac':'flac'}[mime];
 try{
  const {stdout}=await run(process.env.MUSE_FFPROBE||'ffprobe',[
   '-v','error','-protocol_whitelist','file','-f',format,'-show_entries','stream=codec_type,codec_name:format=duration','-of','json',path
  ],mediaOptions);
  const info=JSON.parse(stdout.toString());
  if(info.format?.duration>0&&info.streams.length===1&&info.streams[0].codec_type==='audio'&&info.streams[0].codec_name)return;
 }catch{}
 throw new AppError(400,'音频无法读取，请使用有效的 MP3、WAV、OGG 或 FLAC 文件');
}
