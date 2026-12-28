import {basename} from 'node:path';
import {readDirectorStream} from './director-stream.mjs';
import {SEEDANCE,SEED_TASKS,stageClip,removeStagedClip} from './seedance.mjs';
import {directorContent,referenceAssets,videoContent} from './studio-references.mjs';
import {localDirector,settleAgent} from './director.mjs';
import {directorMessages,museExecute,resolveDependencies} from './studio-worker.mjs';
import {join} from 'node:path';
import {now,check} from './db.mjs';
import {saveMedia,discardMedia,loadMedia,download,IMAGE_LIMIT,VIDEO_LIMIT} from './media.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export function createWorker(store,config,routing=null){
 let stopping=false;const active=new Set(),museActive=new Set();
 const listeners=new Map(),drafts=new Map();
 function subscribe(cid,listener){
  const group=listeners.get(cid)??new Set();
  if(group.size>=12)return null;
  group.add(listener);listeners.set(cid,group);
  for(const draft of drafts.values())if(draft.cid===cid)listener(draft);
  return ()=>{group.delete(listener);if(!group.size)listeners.delete(cid);};
 }
 function publish(jobId,cid,preview=null){
  if(!cid)return;
  const event={cid,jobId,preview};
  if(preview)drafts.set(jobId,event);else drafts.delete(jobId);
  for(const listener of listeners.get(cid)??[])listener(event);
 }
 const clean=message=>[config.apiKey,...Object.values(routing?.pairs??{}).map(r=>r.key)].filter(Boolean).reduce((s,k)=>s.replaceAll(k,'[redacted]'),String(message||'上游调用失败')).replace(/sk-[\w-]+/g,'[redacted]').slice(0,600);
 /** @param {{base:string,key:string}} route @param {string} path @param {{method?:string,body?:object,onPlan?:Function}} options */
 async function upstream(route,path,options={}){
  const {method='GET',body}=options;
  const signal=AbortSignal.timeout(config.timeout);
  const r=await fetch(route.base+path,{method,headers:{authorization:`Bearer ${route.key}`,...(body instanceof FormData?{}:{'content-type':'application/json'})},body:body instanceof FormData?body:body===undefined?undefined:JSON.stringify(body),signal,redirect:'error'});
  if(options.onPlan&&r.ok&&r.headers.get('content-type')?.includes('text/event-stream'))return readDirectorStream(r.body,options.onPlan);
  const chunks=[];let length=0;for await (const chunk of r.body){length+=chunk.length;if(length>32*1024*1024)throw new Error('上游响应超过限制');chunks.push(chunk);}
  const text=Buffer.concat(chunks).toString();let payload;try{payload=JSON.parse(text);}catch{throw new Error(`上游返回非 JSON（HTTP ${r.status}）`);}
  if(!r.ok||payload?.error&&!(method==='GET'&&path.startsWith(SEED_TASKS+'/')&&payload.status==='failed')||payload?.success===false){const taskId=payload?.request_id||payload?.task_id||payload?.id||payload?.data?.request_id;const e=Object.assign(new Error(clean(payload?.error?.message||payload?.message||payload?.error||`上游 HTTP ${r.status}`)),{definite:(r.status>=400&&r.status<500&&r.status!==408||Boolean(payload?.error)&&r.ok)&&!taskId,http:r.status,safeRetry:method==='POST'&&[402,429].includes(r.status)&&!taskId});throw e;}
  return payload;
 }
 function parseImage(payload){return Array.isArray(payload?.data)?payload.data.filter(v=>v?.url||v?.b64_json):[];}
 async function materialize(job,payload){
  const assets=[];
  try{
   if(job.kind==='agent'){
    const text=payload?.choices?.[0]?.message?.content;check(typeof text==='string'&&text.trim(),502,'Agent 未返回有效文本');
    let plan=[];try{const obj=JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g,''));if(Array.isArray(obj.images))plan=obj.images.slice(0,4).filter(x=>typeof x?.prompt==='string'&&x.prompt.trim()).map(x=>({title:String(x.title||'创作画面').slice(0,80),prompt:x.prompt.slice(0,4000)}));}catch{}
    settleAgent(store,config,job,text,plan);return;
   }
   if(job.kind==='video'){
    const url=payload?.task?.content?.url;check(typeof url==='string',502,'视频终态未返回可用 URL');
    const b=await download(url,{limit:VIDEO_LIMIT});assets.push(await saveMedia(config.mediaDir,b,job.prompt,'video',config.objectStorage));
   }else{
    const items=parseImage(payload);check(items.length>0&&items.length<=4,502,'上游没有返回有效图片');
    for(const item of items){
     let b;if(item.b64_json){check(typeof item.b64_json==='string'&&item.b64_json.length<IMAGE_LIMIT*1.4,502,'上游图片过大');b=Buffer.from(item.b64_json,'base64');}else b=await download(item.url,{limit:IMAGE_LIMIT});
     assets.push(await saveMedia(config.mediaDir,b,job.prompt,'image',config.objectStorage));
    }
   }
   const used=store.get('SELECT COALESCE(sum(bytes),0) n FROM assets WHERE user_id=?',job.user_id).n;
   check(used+assets.reduce((n,a)=>n+a.bytes,0)<=config.storageLimit,413,'资产空间不足，请联系管理员');
   store.settle(job.id,'succeeded',null,{assetIds:assets.map(a=>a.id)},assets);
  }catch(e){await discardMedia(config.mediaDir,assets,config.objectStorage);throw e;}
 }
 async function execute(job){
  let payload=job.result?JSON.parse(job.result):null;let submitted=Boolean(job.upstream_id||job.result);
  const seed=job.model===SEEDANCE&&job.kind==='video';
  const params=JSON.parse(job.params);
  let route=routing?routing.resolve(job):{base:config.baseUrl,key:config.apiKey};
  const request=(path,options={})=>upstream(route,path,options);
  const channelIds=()=>{const record=store.imageRoute(job.id);let ids=[];try{ids=JSON.parse(record?.candidates||'[]');}catch{}return [...new Set([record?.channel,...ids].filter(Boolean))];};
  const channelRecord=id=>id&&store.get('SELECT c.id,c.binding,c.enabled,c.models,c.retry_at,c.concurrency,s.enabled supplier_enabled FROM image_channels c JOIN image_suppliers s ON s.id=c.supplier WHERE c.id=?',id);
  const channelRoute=(record)=>{if(!record?.enabled||!record.supplier_enabled||record.retry_at>Date.now())return null;let models=[];try{models=JSON.parse(record.models||'[]');}catch{}if(!models.includes(job.model))return null;const candidate=routing?.pairs[record.binding];if(!candidate?.key||!candidate.fingerprint)return null;const load=Number(store.get("SELECT count(*) count FROM jobs WHERE kind='image' AND status='running' AND provider_endpoint=? AND id<>?",candidate.fingerprint,job.id)?.count||0);return load>=Number(record.concurrency)?null:candidate;};
  async function submitWithFallback(path,body,onPlan){
   const ids=job.kind==='image'&&job.provider==='tuzi'?channelIds():[];let lastError;
   for(let index=0;index<Math.max(ids.length,1);index++){
    const record=ids[index]?channelRecord(ids[index]):null,candidate=record?channelRoute(record):(!ids.length?route:null);
    if(!candidate)continue;
    try{submitted=true;const value=await upstream(candidate,path,{method:'POST',body,onPlan});if(record)store.recordChannel(record.id,true);route=candidate;return value;}
    catch(error){lastError=error;if(record&&(!error.definite||error.safeRetry||[402,429].includes(error.http)))store.recordChannel(record.id,false,error.message);if(!error.safeRetry||index>=ids.length-1)throw error;const next=channelRecord(ids[index+1]),nextRoute=channelRoute(next);if(!nextRoute)continue;const nextProvider=next.binding==='muse2'?'muse2':'tuzi';store.switchImageRoute(job.id,next.id,nextProvider,nextRoute.fingerprint,`自动切换：${error.message}`);job.provider=nextProvider;job.provider_endpoint=nextRoute.fingerprint;}
   }
   throw lastError||new Error('没有可用渠道');
  }
  try{
   if(params.director&&params.provider==='local'){
    const canvas=store.owned('canvases',job.user_id,params.canvasId);
    const reply=localDirector(JSON.parse(canvas.document),params.selected,job.prompt);
    settleAgent(store,config,job,JSON.stringify(reply));return;
   }
   if(payload?._pendingMedia){await materialize(job,payload.payload);return;}
   check(route,409,'原模型渠道未配置或地址已变更，请核对');
   if(job.provider==='muse'||params.provider==='muse'){await museExecute(store,config,job,params,()=>{submitted=true;});return;}
   let alternate=job.provider==='muse2';
   if(!job.upstream_id){
    let path,body;
    if(job.kind==='agent'){
     path='/v1/chat/completions';body={model:job.model,stream:Boolean(params.director&&params.live),max_tokens:params.director?4800:1600,messages:params.director?directorMessages(job,params,config.imageModel):[{role:'system',content:'你是创作策划助手。根据用户目标规划 1 到 4 张图片，返回 JSON：{"summary":"中文说明","images":[{"title":"标题","prompt":"完整图片提示词"}]}。只提供规划，不声称已执行任务，不输出脚本或工具调用。'},{role:'user',content:job.prompt}]};
     if(params.attachments){
      const assets=referenceAssets(store,job.user_id,job.project_id,params.assetIds);
      const user=body.messages.at(-1);
      user.content=await directorContent(config.mediaDir,assets,params.attachments,user.content,config.objectStorage);
     }
    }else if(job.kind==='video'){
     path=seed?SEED_TASKS:'/v2/video_generation';body={model:job.model,content:[{type:'text',text:job.prompt}],duration:params.duration,resolution:params.resolution??'768P',ratio:params.ratio};
     const ids=[...(params.generatedRefs||[]),...(params.assetIds||[])];
     if(ids.length){
      const assets=referenceAssets(store,job.user_id,job.project_id,ids);
      const clip=assets.find(a=>a.mime==='video/mp4');
      let reference='';
      if(seed&&clip){
       reference=await stageClip(config.mediaDir,clip,request,id=>{
        params.stagedClip=id;
        store.run("UPDATE jobs SET params=json_set(params,'$.stagedClip',?) WHERE id=?",id,job.id);
       },delay,()=>stopping,config.objectStorage);
       check(!stopping,503,'已停止调度');
      }
      body.content.push(...await videoContent(config.mediaDir,assets,reference,config.objectStorage));
     }
    }else if(params.assetId||params.assetIds?.length){
     const refs=referenceAssets(store,job.user_id,job.project_id,params.assetIds||[params.assetId],{video:false});
     body=new FormData();body.set('model',job.model);body.set('prompt',job.prompt);body.set('n','1');body.set('size',params.size);
     for(const a of refs)body.append('image',new Blob([await loadMedia(config.mediaDir,a,config.objectStorage)],{type:a.mime}),basename(a.path));
     if(alternate){body.set('async','true');body.set('response_format','b64_json');}
     path='/v1/images/edits';
    }else{path='/v1/images/generations';body={model:job.model,prompt:job.prompt,n:1,size:params.size,...(alternate?{async:true,response_format:'b64_json'}:{})};}
    if(job.model==='gpt-image-2'&&job.kind==='image'&&!alternate){
     if(body instanceof FormData)body.set('response_format','b64_json');
     else body.response_format='b64_json';
    }
    // This marker is persisted before the only paid POST. Unknown outcomes are never resubmitted.
    store.run('UPDATE jobs SET status=?,updated_at=? WHERE id=?','running',now(),job.id);
    const onPlan=params.director&&params.live?draft=>publish(job.id,params.canvasId,draft):undefined;
    onPlan?.({stage:'thinking',operations:[]});
    payload=await submitWithFallback(path,body,onPlan);alternate=job.provider==='muse2';
    if(job.kind==='agent'||parseImage(payload).length){store.run('UPDATE jobs SET result=?,updated_at=? WHERE id=?',JSON.stringify({_pendingMedia:true,payload}),now(),job.id);await materialize(job,payload);return;}
    const upstreamId=payload?.request_id||payload?.task_id||payload?.id||payload?.data?.request_id;
    check(typeof upstreamId==='string'&&upstreamId.length>0&&upstreamId.length<500,502,'上游未返回结果或任务 ID，需人工核对');
    job.upstream_id=upstreamId;store.run('UPDATE jobs SET upstream_id=?,updated_at=? WHERE id=?',upstreamId,now(),job.id);
   }
   const deadline=Date.now()+config.pollDeadline;let attempt=0,errors=0;
   while(!stopping&&Date.now()<deadline){
    await delay(Math.min(config.pollInterval*(1+attempt++/4),15000));
    if(stopping)return;
    const remote=encodeURIComponent(job.upstream_id);
    const query=seed?SEED_TASKS+'/'+remote:job.kind==='video'?'/v2/query/video_generation/'+remote:alternate?'/v1/images/tasks/'+remote:'/v1/images/generations/result?request_id='+remote;
    try{payload=await upstream(route,query);errors=0;}catch(e){if(++errors>=5||[401,403,404].includes(e.http))throw e;continue;}
    if(seed)payload={task:{status:payload.status,content:{url:payload.content?.video_url},error:payload.error}};
    const status=String(job.kind==='video'?payload?.task?.status:payload?.status||payload?.data?.status||'').toLowerCase();
    if(['failed','failure','error','cancelled','canceled','expired'].includes(status)){store.settle(job.id,'failed',clean(payload?.task?.error?.message||payload?.error?.message||'上游任务失败'));return;}
    if(job.kind==='video'&&status==='succeeded'||job.kind!=='video'&&parseImage(payload).length){store.run('UPDATE jobs SET result=?,updated_at=? WHERE id=?',JSON.stringify({_pendingMedia:true,payload}),now(),job.id);await materialize(job,payload);return;}
   }
   if(!stopping)throw new Error('查询期限已到，保留任务 ID 与冻结额度，等待核对');
  }catch(e){
   if(stopping)return;
   const current=store.get('SELECT * FROM jobs WHERE id=?',job.id);
   const networkError=current.upstream_id||current.result?'连接中断，可稍后恢复查询或下载':
    submitted?'提交时连接中断，未收到任务编号。请核对上游记录，避免重复计费。':'连接上游失败，尚未提交生成';
   const message=/token quota is not enough/i.test(e.message)?'上游密钥余额不足，请检查网关额度或选择较低清晰度。':e.message==='fetch failed'?networkError:e.message;
   if(e.terminal||(!submitted||e.definite)&&!current.upstream_id&&!current.result)store.settle(job.id,'failed',clean(message));
   else store.run('UPDATE jobs SET status=?,error=?,updated_at=? WHERE id=?','uncertain',clean(message),now(),job.id);
   console.error(JSON.stringify({event:'task_error',jobId:job.id,status:e.http||null,message:clean(e.message)}));
  }finally{
   if(seed&&params.stagedClip&&route){
    const current=store.get('SELECT status,result FROM jobs WHERE id=?',job.id);
    if(['failed','succeeded'].includes(current.status)||current.result){
     try{
      await removeStagedClip(params.stagedClip,request);
      store.run("UPDATE jobs SET params=json_remove(params,'$.stagedClip') WHERE id=?",job.id);
     }catch{console.error(JSON.stringify({event:'clip_cleanup_pending',jobId:job.id}));}
    }
   }
  }
 }
 function pump(){
  if(stopping)return;
  const queued=store.all("SELECT * FROM jobs WHERE status='queued' ORDER BY created_at,rowid");
  for(let job of queued){
   if(active.size>=config.concurrency)break;
   if(active.has(job.id))continue;
   const imageRoute=job.kind==='image'&&job.provider==='tuzi'?store.imageRoute(job.id):null;
   const imageChannel=imageRoute?.channel&&store.get('SELECT concurrency FROM image_channels WHERE id=?',imageRoute.channel);
   if(imageChannel&&Number(store.get("SELECT count(*) count FROM jobs WHERE kind='image' AND status='running' AND provider_endpoint=?",job.provider_endpoint)?.count||0)>=Number(imageChannel.concurrency))continue;
   if(store.user(job.user_id)?.disabled&&!job.upstream_id&&!job.result){store.settle(job.id,'cancelled','账号停用，取消尚未提交的任务');continue;}
   const p=JSON.parse(job.params);
   if(p.paused)continue;
   const dependency=resolveDependencies(store,job,p);
   if(dependency==='wait')continue;
   if(dependency==='failed'){store.settle(job.id,'cancelled','静帧依赖未成功，视频未提交');continue;}
   const isMuse=job.provider==='muse'||p.provider==='muse';
   if(isMuse){
    if(museActive.size>=(config.muse?.concurrency??1))continue;
   }
   const endpoint=routing?.pairs[job.provider]?.fingerprint??'legacy';
   job=store.get("UPDATE jobs SET status='running', updated_at=?, provider_endpoint=CASE WHEN provider_endpoint='legacy' AND upstream_id IS NULL AND result IS NULL THEN ? ELSE provider_endpoint END WHERE id=? AND status='queued' RETURNING *",now(),endpoint,job.id);
   if(!job)continue;
   if(isMuse)museActive.add(job.id);
   active.add(job.id);
   execute(job).finally(()=>{active.delete(job.id);museActive.delete(job.id);publish(job.id,p.canvasId);pump();});
  }
 }
 function recover(){
  for(const j of store.all("SELECT * FROM jobs WHERE status='running'")){
   if(j.upstream_id||j.result)store.run("UPDATE jobs SET status='queued' WHERE id=?",j.id);
   else store.run("UPDATE jobs SET status='uncertain',error=? WHERE id=?",'服务中断时上游结果未知；为避免重复扣费，不自动重发',j.id);
  }pump();
 }
 function canResume(j){return Boolean(j?.status==='uncertain'&&(j.result||j.upstream_id&&(!routing||routing.resolve(j))));}
 function resume(jid){const j=store.get('SELECT * FROM jobs WHERE id=?',jid);check(canResume(j),409,'该任务无法安全恢复，需管理员核对原渠道');store.run("UPDATE jobs SET status='queued',error=NULL WHERE id=?",jid);pump();}
 function stop(){stopping=true;}
 return {pump,recover,resume,canResume,stop,active,subscribe};
}
