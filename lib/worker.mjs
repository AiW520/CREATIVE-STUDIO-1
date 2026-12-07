import {join} from 'node:path';
import {now,check} from './db.mjs';
import {saveMedia,discardMedia,loadMedia,download,IMAGE_LIMIT,VIDEO_LIMIT} from './media.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export function createWorker(store,config){
 let stopping=false;const active=new Set();
 const headers={authorization:`Bearer ${config.apiKey}`};
 const clean=message=>String(message||'上游调用失败').replaceAll(config.apiKey||'__NO_KEY__','[redacted]').replace(/sk-[\w-]+/g,'[redacted]').slice(0,600);
 async function upstream(path,{method='GET',body}={}){
  const signal=AbortSignal.timeout(config.timeout);
  const r=await fetch(config.baseUrl+path,{method,headers:{...headers,...(body instanceof FormData?{}:{'content-type':'application/json'})},body:body instanceof FormData?body:body===undefined?undefined:JSON.stringify(body),signal,redirect:'error'});
  const chunks=[];let length=0;for await (const chunk of r.body){length+=chunk.length;if(length>32*1024*1024)throw new Error('上游响应超过限制');chunks.push(chunk);}
  const text=Buffer.concat(chunks).toString();let payload;try{payload=JSON.parse(text);}catch{throw new Error(`上游返回非 JSON（HTTP ${r.status}）`);}
  if(!r.ok||payload?.error||payload?.success===false){const e=new Error(clean(payload?.error?.message||payload?.message||payload?.error||`上游 HTTP ${r.status}`));e.definite=r.status>=400&&r.status<500&&r.status!==408||Boolean(payload?.error)&&r.ok;e.http=r.status;throw e;}
  return payload;
 }
 function parseImage(payload){return Array.isArray(payload?.data)?payload.data.filter(v=>v?.url||v?.b64_json):[];}
 async function materialize(job,payload){
  const assets=[];
  try{
   if(job.kind==='agent'){
    const text=payload?.choices?.[0]?.message?.content;check(typeof text==='string'&&text.trim(),502,'Agent 未返回有效文本');
    let plan=[];try{const obj=JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g,''));if(Array.isArray(obj.images))plan=obj.images.slice(0,4).filter(x=>typeof x?.prompt==='string'&&x.prompt.trim()).map(x=>({title:String(x.title||'创作画面').slice(0,80),prompt:x.prompt.slice(0,4000)}));}catch{}
    store.settle(job.id,'succeeded',null,{text:text.slice(0,24000),plan});return;
   }
   if(job.kind==='video'){
    const url=payload?.task?.content?.url;check(typeof url==='string',502,'视频终态未返回可用 URL');
    const b=await download(url,{limit:VIDEO_LIMIT});assets.push(await saveMedia(config.mediaDir,b,job.prompt,'video'));
   }else{
    const items=parseImage(payload);check(items.length>0&&items.length<=4,502,'上游没有返回有效图片');
    for(const item of items){
     let b;if(item.b64_json){check(typeof item.b64_json==='string'&&item.b64_json.length<IMAGE_LIMIT*1.4,502,'上游图片过大');b=Buffer.from(item.b64_json,'base64');}else b=await download(item.url,{limit:IMAGE_LIMIT});
     assets.push(await saveMedia(config.mediaDir,b,job.prompt,'image'));
    }
   }
   const used=store.get('SELECT COALESCE(sum(bytes),0) n FROM assets WHERE user_id=?',job.user_id).n;
   check(used+assets.reduce((n,a)=>n+a.bytes,0)<=config.storageLimit,413,'资产空间不足，请联系管理员');
   store.settle(job.id,'succeeded',null,{assetIds:assets.map(a=>a.id)},assets);
  }catch(e){await discardMedia(config.mediaDir,assets);throw e;}
 }
 async function execute(job){
  let payload=job.result?JSON.parse(job.result):null;let submitted=Boolean(job.upstream_id||job.result);
  try{
   const params=JSON.parse(job.params);
   if(payload?._pendingMedia){await materialize(job,payload.payload);return;}
   if(!job.upstream_id){
    let path,body;
    if(job.kind==='agent'){
     path='/v1/chat/completions';body={model:job.model,stream:false,max_tokens:1600,messages:[{role:'system',content:'你是创作策划助手。根据用户目标规划 1 到 4 张图片，返回 JSON：{"summary":"中文说明","images":[{"title":"标题","prompt":"完整图片提示词"}]}。只提供规划，不声称已执行任务，不输出脚本或工具调用。'},{role:'user',content:job.prompt}]};
    }else if(job.kind==='video'){
     path='/v2/video_generation';body={model:job.model,content:[{type:'text',text:job.prompt}],duration:params.duration,resolution:params.resolution??'768P',ratio:params.ratio};
    }else if(params.assetId){
     const a=store.owned('assets',job.user_id,params.assetId);check(!a.deleted&&a.mime.startsWith('image/'),400,'参考图不可用');
     body=new FormData();body.set('model',job.model);body.set('prompt',job.prompt);body.set('n','1');body.set('size',params.size);body.set('image',new Blob([await loadMedia(config.mediaDir,a)],{type:a.mime}),a.path);
     path='/v1/images/edits';
    }else{path='/v1/images/generations';body={model:job.model,prompt:job.prompt,n:1,size:params.size};}
    // This marker is persisted before the only paid POST. Unknown outcomes are never resubmitted.
    store.run('UPDATE jobs SET status=?,updated_at=? WHERE id=?','running',now(),job.id);
    submitted=true;payload=await upstream(path,{method:'POST',body});
    if(job.kind==='agent'||parseImage(payload).length){store.run('UPDATE jobs SET result=?,updated_at=? WHERE id=?',JSON.stringify({_pendingMedia:true,payload}),now(),job.id);await materialize(job,payload);return;}
    const upstreamId=payload?.request_id||payload?.task_id||payload?.id||payload?.data?.request_id;
    check(typeof upstreamId==='string'&&upstreamId.length>0&&upstreamId.length<500,502,'上游未返回结果或任务 ID，需人工核对');
    job.upstream_id=upstreamId;store.run('UPDATE jobs SET upstream_id=?,updated_at=? WHERE id=?',upstreamId,now(),job.id);
   }
   const deadline=Date.now()+config.pollDeadline;let attempt=0,errors=0;
   while(!stopping&&Date.now()<deadline){
    await delay(Math.min(config.pollInterval*(1+attempt++/4),15000));
    if(stopping)return;
    try{payload=await upstream(job.kind==='video'?`/v2/query/video_generation/${encodeURIComponent(job.upstream_id)}`:`/v1/images/generations/result?request_id=${encodeURIComponent(job.upstream_id)}`);errors=0;}catch(e){if(++errors>=5||e.http===401||e.http===403)throw e;continue;}
    const status=String(job.kind==='video'?payload?.task?.status:payload?.status||payload?.data?.status||'').toLowerCase();
    if(['failed','failure','error','cancelled','canceled'].includes(status)){store.settle(job.id,'failed',clean(payload?.task?.error?.message||payload?.error?.message||'上游任务失败'));return;}
    if(job.kind==='video'&&status==='succeeded'||job.kind!=='video'&&parseImage(payload).length){store.run('UPDATE jobs SET result=?,updated_at=? WHERE id=?',JSON.stringify({_pendingMedia:true,payload}),now(),job.id);await materialize(job,payload);return;}
   }
   if(!stopping)throw new Error('查询期限已到，保留任务 ID 与冻结额度，等待核对');
  }catch(e){
   if(stopping)return;
   const current=store.get('SELECT * FROM jobs WHERE id=?',job.id);
   const message=e.message==='fetch failed'?'连接上游失败，任务结果待核对；可稍后恢复查询':e.message;
   if((!submitted||e.definite)&&!current.upstream_id&&!current.result)store.settle(job.id,'failed',clean(message));
   else store.run('UPDATE jobs SET status=?,error=?,updated_at=? WHERE id=?','uncertain',clean(message),now(),job.id);
   console.error(JSON.stringify({event:'task_error',jobId:job.id,status:e.http||null,message:clean(e.message)}));
  }
 }
 function pump(){if(stopping)return;const queued=store.all("SELECT * FROM jobs WHERE status='queued' ORDER BY created_at LIMIT 10");for(const job of queued){if(active.size>=config.concurrency)break;if(active.has(job.id))continue;if(store.user(job.user_id)?.disabled&&!job.upstream_id&&!job.result){store.settle(job.id,'cancelled','账号停用，取消尚未提交的任务');continue;}active.add(job.id);store.run('UPDATE jobs SET status=?,updated_at=? WHERE id=?','running',now(),job.id);execute(job).finally(()=>{active.delete(job.id);pump();});}}
 function recover(){
  for(const j of store.all("SELECT * FROM jobs WHERE status='running'")){
   if(j.upstream_id||j.result)store.run("UPDATE jobs SET status='queued' WHERE id=?",j.id);
   else store.run("UPDATE jobs SET status='uncertain',error=? WHERE id=?",'服务中断时上游结果未知；为避免重复扣费，不自动重发',j.id);
  }pump();
 }
 function resume(jid){const j=store.get('SELECT * FROM jobs WHERE id=?',jid);check(j?.status==='uncertain'&&(j.upstream_id||j.result),409,'该任务无可安全恢复的查询 ID，需管理员核对');store.run("UPDATE jobs SET status='queued',error=NULL WHERE id=?",jid);pump();}
 function stop(){stopping=true;}
 return {pump,recover,resume,stop,active};
}
