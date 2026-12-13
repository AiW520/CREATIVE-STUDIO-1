import {setTimeout as wait} from 'node:timers/promises';
import {download,IMAGE_LIMIT,VIDEO_LIMIT,mediaType} from './media.mjs';

// Studio presets from the audited gateway's prompt builders and console.
// The gateway expresses these settings as prompt instructions.
const PRESETS = {
 'muse-image':{kind:'image',ratios:['1:1','3:4','4:3','9:16','16:9'],durations:[],resolutions:[],maxReferences:10},
 'muse-video':{kind:'video',ratios:['9:16','16:9'],durations:Array.from({length:10},(_,i)=>i+1),resolutions:['720p','1080p'],maxReferences:10},
 'muse-spark':{kind:'agent',ratios:[],durations:[],resolutions:[],maxReferences:0}
};
const JSON_LIMIT=4*1024*1024;
const REFERENCE_TOTAL=30*1024*1024;
const VALID_ROLES=new Set(['reference','first_frame','firstFrame']);
const FAILURE=new Set(['failed','failure','error','cancelled','canceled']);
const DONE=new Set(['completed','succeeded','success','done']);
const POLLING=new Set(['queued','pending','running','processing','in_progress']);
const REJECTIONS=new Set([400,401,403,404,405,413,415,422,429]);
const idPattern=/^[A-Za-z0-9_-]{1,256}$/;
const mediaPathPattern=/^\/v1\/media\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,198}$/;
const limitInt=(value,fallback,min,max)=>/^\d+$/.test(String(value??''))?Math.min(max,Math.max(min,Number(value))):fallback;
/** @param {string} message @param {{definite?:boolean,terminal?:boolean,http?:number}} options */
function failure(message,{definite=false,terminal=false,http}={}){
 return Object.assign(new Error(message),{name:'MuseProviderError',definite,terminal,http});
}
const rejectInput=message=>{throw failure(message,{definite:true,http:400});};
const capability=(id)=>Object.hasOwn(PRESETS,id)?{id,...structuredClone(PRESETS[id]),parameterMode:'prompt',firstFrame:id==='muse-video'?'prompt':false,lastFrame:false,cancellation:false,maxOutputs:1}:null;
export const museCapabilities=(id,kind)=>{
 const model=capability(id);return model&&(!kind||kind===model.kind)?model:null;
};

function formatReferences(references,model){
 if(!Array.isArray(references)||references.length>model.maxReferences)rejectInput(`最多支持 ${model.maxReferences} 张参考图`);
 let size=0,firstFrames=0;
 const verified=references.map(reference=>{
  if(!reference||typeof reference!=='object')rejectInput('Muse 参考图格式不正确');
  const {buffer,mime,role='reference'}=reference;
  if(!VALID_ROLES.has(role)||role!=='reference'&&model.kind!=='video')rejectInput('Muse 不支持该参考素材用途');
  if(role!=='reference'&&++firstFrames>1)rejectInput('视频只接受一张起始画面参考');
  if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>IMAGE_LIMIT||(size+=buffer.length)>REFERENCE_TOTAL)rejectInput('参考图超过大小限制');
  let detected;try{detected=mediaType(buffer).mime;}catch{rejectInput('参考图必须是可识别的 PNG、JPEG 或 WebP');}
  if(!detected.startsWith('image/')||mime!==detected)rejectInput('参考图内容和文件类型不匹配');
  return {buffer,mime,first:role!=='reference'};
 });
 verified.sort((a,b)=>Number(b.first)-Number(a.first));
 return verified.map(({buffer,mime})=>`data:${mime};base64,${buffer.toString('base64')}`);
}

export function validateMuseParams(id,kind,params={},referenceCount=0){
 const model=museCapabilities(id,kind);
 if(!model)rejectInput('该 Muse 模型与任务类型不匹配');
 if(!params||typeof params!=='object'||Array.isArray(params))rejectInput('Muse 参数格式无效');
 if(!Number.isInteger(referenceCount)||referenceCount<0||referenceCount>model.maxReferences)rejectInput('Muse 不支持该参考图数量');
 if(params.n!==undefined&&params.n!==1)rejectInput('Muse 每次任务只生成一个结果');
 if(['first_frame','last_frame','firstFrame','lastFrame','negative_prompt','negativePrompt','seed','referenceWeight','image[]'].some(key=>params[key]!=null))rejectInput('Muse 当前接口不支持该独立控制参数');
 const body={model:model.id};
 if(params.ratio!=null&&params.ratio!==''&&params.ratio!=='auto'){
  if(!model.ratios.includes(params.ratio))rejectInput('Muse 不支持该预设宽高比');
  body.aspect_ratio=params.ratio;
 }
 if(params.duration!=null){
  if(!model.durations.includes(params.duration))rejectInput('Muse 不支持该时长设置');
  body.duration=params.duration;
 }
 if(params.resolution!=null&&params.resolution!==''){
  const resolution=model.resolutions.find(value=>typeof params.resolution==='string'&&value.toLowerCase()===params.resolution.toLowerCase());
  if(!resolution)rejectInput('Muse 不支持该独立分辨率设置');
  body.resolution=resolution;
 }
 if(params.size!=null&&params.size!==''&&params.size!=='auto')rejectInput('Muse 暂未验证精确图片尺寸');
 return body;
}

function generationBody(input,model){
 const {prompt,kind,references=[],params={},messages}=input;
 const body=validateMuseParams(model.id,kind,params,references?.length);
 const images=formatReferences(references,model);
 if(kind==='agent'){
  const chat=messages??[{role:'user',content:prompt}];
  if(!Array.isArray(chat)||!chat.length||chat.length>40||chat.some(m=>!m||!['system','user','assistant'].includes(m.role)||typeof m.content!=='string'||!m.content.trim()||m.content.length>40000)||chat.reduce((n,m)=>n+m.content.length,0)>100000)rejectInput('Muse 导演消息格式或长度无效');
  return {...body,stream:false,messages:chat.map(({role,content})=>({role,content}))};
 }
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>40000)rejectInput('Muse 提示词为空或超过长度限制');
 body.prompt=prompt.trim();
 if(images.length)body.images=images;
 return kind==='image'?{...body,response_format:'url'}:body;
}

async function readLimited(response,limit){
 const chunks=[];let size=0;
 try{
  for await(const chunk of response.body??[]){
   size+=chunk.length;
   if(size>limit)throw failure('Muse 响应超过大小限制');
   chunks.push(chunk);
  }
 }catch(error){
  if(error.name==='MuseProviderError')throw error;
  throw failure('读取 Muse 响应中断');
 }
 return Buffer.concat(chunks);
}

export function createMuseProvider(env=process.env){
 const enabled=/^(1|true|yes|on)$/i.test(env.MUSE2_ENABLED??'');
 const concurrency=limitInt(env.MUSE2_CONCURRENCY,1,1,16);
 const timeoutMs=limitInt(env.MUSE2_TIMEOUT_MS,15*60_000,50,60*60_000);
 const pollMs=limitInt(env.MUSE2_POLL_MS,2000,10,30000);
 const key=String(env.MUSE2_API_KEY??'').trim();
 let base,configError;
 if(enabled){
  try{
   const u=new URL(env.MUSE2_BASE_URL);
   if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)throw new Error('invalid');
   u.pathname=u.pathname.replace(/\/+$/,'').replace(/\/v1$/,'');
   base=u;
  }catch{configError='Muse 服务地址未配置或格式不正确';}
  if(!key||/[\u0000-\u001F\u007F]/.test(key))configError??='Muse API 密钥未配置或格式不正确';
 }
 const configured=enabled&&!configError;
 const headers={authorization:`Bearer ${key}`};
 const pathUrl=path=>new URL(base.pathname.replace(/\/$/,'')+'/v1'+path,base);
 /** @param {string} path @param {{body?:object,idempotency?:string,signal?:AbortSignal,submit?:boolean}} options */
 async function request(path,{body,idempotency,signal,submit=false}={}){
  let response;
  const requestSignal=body&&path==='/chat/completions'?signal:AbortSignal.any([signal,AbortSignal.timeout(Math.min(timeoutMs,30000))]);
  try{
   response=await fetch(pathUrl(path),{method:body?'POST':'GET',signal:requestSignal,redirect:'error',headers:{...headers,...(body?{'content-type':'application/json'}:{}),...(idempotency?{'idempotency-key':idempotency}:{})},body:body?JSON.stringify(body):undefined});
  }catch{throw failure(requestSignal.aborted?'Muse 请求已中断或超时':'连接 Muse 服务失败');}
  if(!response.ok){
   await response.body?.cancel().catch(()=>{});
   throw failure(`Muse 服务返回 HTTP ${response.status}`,{http:response.status,definite:submit&&REJECTIONS.has(response.status)});
  }
  const bytes=await readLimited(response,JSON_LIMIT);
  let payload;try{payload=JSON.parse(bytes.toString('utf8'));}catch{throw failure('Muse 返回无效 JSON');}
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw failure('Muse 响应格式无效');
  return payload;
 }

 async function inspect(){
  const result={enabled,configured,online:false,concurrency,timeoutMs,models:[]};
  if(!configured)return {...result,error:configError??null};
  try{
   const response=await request('/models',{signal:AbortSignal.timeout(Math.min(timeoutMs,5000))});
   if(!Array.isArray(response.data))throw failure('Muse 模型列表格式无效');
   const ids=new Set(response.data.map(item=>item?.id));
   return {...result,online:true,models:[...ids].map(capability).filter(Boolean),error:null};
  }catch(error){
   return {...result,error:error instanceof Error&&error.name==='MuseProviderError'?error.message:'连接 Muse 服务失败'};
  }
 }

 async function loadResult(payload,kind,signal){
  const value=kind==='image'?(payload.data?.[0]?.url??payload.result?.url??payload.url):(payload.video?.url??payload.result?.url??payload.url);
  if(typeof value!=='string'||!value||value.length>8192)throw failure('Muse 任务完成但没有可用的媒体链接');
  const limit=kind==='image'?IMAGE_LIMIT:VIDEO_LIMIT;
  let url;try{url=new URL(value,base);}catch{throw failure('Muse 返回无效媒体链接');}
  if(url.username||url.password)throw failure('Muse 媒体链接带有未预期的认证信息');
  const prefix=base.pathname.replace(/\/$/,'');
  const mediaPath=url.pathname.startsWith(prefix+'/')?url.pathname.slice(prefix.length):url.pathname;
  const gatewayMedia=mediaPathPattern.test(mediaPath)&&!mediaPath.includes('..');
  if(gatewayMedia){
   // The gateway may publish its media endpoint under a different external hostname.
   // Resolve known local media paths through the server-configured origin.
   const file=url.pathname.split('/').at(-1);
   url=pathUrl('/media/'+file);
  }else if(url.protocol!=='https:'||url.origin===base.origin){
   throw failure('Muse 媒体链接不符合允许的地址规则');
  }
  let buffer,mime;
  try{
   if(gatewayMedia){
    const response=await fetch(url,{headers,signal,redirect:'manual'});
    if([301,302,303,307,308].includes(response.status)){
     const location=response.headers.get('location');
     await response.body?.cancel().catch(()=>{});
     const external=new URL(location??'',url);
     if(external.protocol!=='https:'||external.origin===base.origin||external.username||external.password)throw failure('Muse 媒体跳转目的地无效');
     buffer=await download(external.href,{limit,redirects:3});
     signal.throwIfAborted();
    }else{
     if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      throw failure('Muse 网关未提供可用媒体');
     }
     buffer=await readLimited(response,limit);
    }
   }else{
    // Public object storage never receives a gateway credential, even after redirects.
    buffer=await download(url.href,{limit,redirects:3});
    signal.throwIfAborted();
   }
   mime=mediaType(buffer).mime;
  }catch{throw failure('Muse 媒体下载失败或媒体内容无效');}
  if(!mime.startsWith(kind+'/'))throw failure('Muse 返回的媒体与任务类型不匹配');
  return {buffer,mime};
 }

 async function generate(input){
  const {model,kind,jobId,onSubmitted,onProgress,upstreamId,signal:outerSignal}=input;
  if(!configured)throw failure(configError??'Muse 服务未启用',{definite:!upstreamId});
  const cap=museCapabilities(model,kind);
  if(!cap||!kind)rejectInput('该 Muse 模型与任务类型不匹配');
  const deadline=AbortSignal.timeout(timeoutMs);
  const signal=outerSignal?AbortSignal.any([outerSignal,deadline]):deadline;
  if(signal.aborted)throw failure('Muse 任务等待已中断',{definite:!upstreamId});
  let id=upstreamId;
  if(!id){
   const body=generationBody(input,cap);
   if(kind==='agent'){
    const payload=await request('/chat/completions',{body,signal,submit:true});
    const text=payload.choices?.[0]?.message?.content;
    if(typeof text!=='string'||!text.trim())throw failure('Muse 导演未返回有效文本');
    return {text};
   }
   if(kind==='image'&&(!idPattern.test(jobId??'')))rejectInput('Muse 图片任务缺少可用的幂等标识');
   const payload=await request(kind==='image'?'/images/tasks':'/videos',{body,signal,submit:true,idempotency:kind==='image'?jobId:undefined});
   id=payload.task_id??payload.id;
   if(typeof id!=='string'||!idPattern.test(id))throw failure('Muse 未返回有效任务 ID，需先核对上游状态');
   await onSubmitted?.(id);
  }
  if(kind==='agent'||typeof id!=='string'||!idPattern.test(id))throw failure('Muse 恢复任务缺少有效的上游查询 ID');
  const path=(kind==='image'?'/images/tasks/':'/videos/')+encodeURIComponent(id);
  let errors=0;
  while(!signal.aborted){
   let payload;
   try{payload=await request(path,{signal});errors=0;}catch(error){
    if(++errors>=4||[401,403,404].includes(error.http))throw error;
   }
   if(payload){
    const status=typeof payload.status==='string'?payload.status.toLowerCase():'';
    if(typeof payload.progress==='number'&&Number.isFinite(payload.progress))await onProgress?.(Math.min(100,Math.max(0,payload.progress)));
    if(DONE.has(status))return loadResult(payload,kind,signal);
    if(FAILURE.has(status)){
     // The gateway records interrupted work as failed even when delivery is unknown.
     if(payload.error_code==='server_restarted')throw failure('Muse 服务重启中断任务，结果仍需核对');
     throw failure(`Muse 上游任务${['cancelled','canceled'].includes(status)?'已取消':'执行失败'}`,{definite:true,terminal:true});
    }
    if(!POLLING.has(status))throw failure('Muse 返回未识别的任务状态，需核对上游');
   }
   try{await wait(pollMs,undefined,{signal});}catch{break;}
  }
  throw failure('Muse 查询期限已到或本地等待已中断，保留任务供恢复');
 }

 return {enabled,configured,concurrency,timeoutMs,inspect,generate};
}
