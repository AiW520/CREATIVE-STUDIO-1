import {SEEDANCE} from './lib/seedance.mjs';
import {validateAudio,attachmentContext,referenceAssets,videoDuration} from './lib/studio-references.mjs';
import {directorContext} from './lib/director.mjs';
import http from 'node:http';
import {scrypt as scryptCallback,randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {pipeline} from 'node:stream/promises';
import {stat,mkdir} from 'node:fs/promises';
import {createReadStream,existsSync} from 'node:fs';
import {resolve,join,extname,sep} from 'node:path';
import {openStore,STUDIO_SCHEMA,AppError,check,id,now} from './lib/db.mjs';
import {saveMedia,discardMedia,IMAGE_LIMIT,withLocalMedia} from './lib/media.mjs';
import {serveAsset} from './lib/serve-asset.mjs';
import {createObjectStorage,verifyStorage} from './lib/object-storage.mjs';
import {createWorker} from './lib/worker.mjs';
import {createMuseProvider} from './lib/muse-provider.mjs';
import {jobRouting} from './lib/job-routing.mjs';
import {gatewayAdminUrl} from './lib/gateway-admin.mjs';
import {channelView,imageChannelPlan,imageMetrics,seedImageChannels} from './lib/channel-registry.mjs';
import {validateGraph,graphTools,checkUnsupported} from './lib/studio-graph.mjs';
import {canvasJobs,canvasPlan,canvasStaleIds,digest,runKey} from './lib/studio-runs.mjs';
import {exportFilm} from './lib/studio-film.mjs';
import {modelCapabilities} from './lib/model-capabilities.mjs';
import {catalogView,ensureSelectable,loadCatalog,mergeModels,normalizeModel,saveCatalog} from './lib/model-catalog.mjs';
const scrypt=promisify(scryptCallback),hash=s=>createHash('sha256').update(s).digest('hex');
const integer=(value,fallback,min,max)=>{const n=Number(value??fallback);if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error('Invalid numeric configuration');return n;};
const dataDir=resolve(process.env.MUSE_DATA_DIR||'./data');
const objectStorage=await createObjectStorage(process.env);
const config={port:integer(process.env.MUSE_API_PORT,8787,1,65535),baseUrl:(process.env.MUSE_NEW_API_BASE_URL||'').replace(/\/$/,''),apiKey:process.env.MUSE_NEW_API_KEY||'',imageModel:process.env.MUSE_IMAGE_MODEL||'',agentModel:process.env.MUSE_AGENT_MODEL||'',videoModel:process.env.MUSE_VIDEO_MODEL||'',mediaDir:join(dataDir,'assets'),objectStorage,timeout:integer(process.env.MUSE_UPSTREAM_TIMEOUT_MS,120000,100,600000),pollInterval:integer(process.env.MUSE_POLL_INTERVAL_MS,3000,10,30000),pollDeadline:integer(process.env.MUSE_POLL_DEADLINE_MS,1200000,100,3600000),concurrency:integer(process.env.MUSE_CONCURRENCY,2,1,4),storageLimit:integer(process.env.MUSE_STORAGE_LIMIT,1073741824,1000000,100000000000)};
const prices={image:integer(process.env.MUSE_IMAGE_CREDITS,12,1,1000000),agent:integer(process.env.MUSE_AGENT_CREDITS,2,1,1000000),video:integer(process.env.MUSE_VIDEO_CREDITS,80,1,1000000)};
const muse=createMuseProvider(process.env);
config.muse=muse;
const referenceVideoModel=process.env.MUSE_REFERENCE_VIDEO_MODEL===SEEDANCE?SEEDANCE:'';
const routing=jobRouting(process.env,muse);
if(routing.imageProvider==='muse2')config.imageModel='muse-image';
const imageRoute=model=>routing.destination(routing.imageProvider,'image',model);
const gatewayAdmin=gatewayAdminUrl(process.env.MUSE_GATEWAY_ADMIN_URL);
const modelEnvDefaults={agentModel:config.agentModel,imageModel:config.imageModel,videoModel:config.videoModel};
let modelCatalog=loadCatalog(dataDir,modelEnvDefaults);
function applyModelDefaults(){
 for(const [kind,key] of [['agent','agentModel'],['image','imageModel'],['video','videoModel']]){
  const selected=modelCatalog.defaults[kind],row=modelCatalog.models.find(m=>m.id===selected&&m.kind===kind);
  config[key]=row?(row.enabled!==false&&row.available!==false?selected:''):modelEnvDefaults[key];
 }
}
applyModelDefaults();
function publicModels(admin=false){
 const view=catalogView(modelCatalog,{admin});
 return {catalog:view,byKind:Object.fromEntries(['agent','image','video'].map(kind=>[kind,view.models.filter(m=>m.kind===kind&&m.enabled&&m.available)]))};
}
async function fetchGatewayModels(route){
 check(route.base&&route.key,503,'tuzi-api 尚未配置');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
  const response=await fetch(route.base+'/v1/models',{redirect:'error',headers:{Authorization:`Bearer ${route.key}`,'Accept':'application/json'},signal:controller.signal});
  let payload={};try{payload=await response.json();}catch{}
  check(response.ok,response.status>=500?503:502,'tuzi-api 模型目录请求失败，HTTP '+response.status);
  const rows=Array.isArray(payload?.data)?payload.data:Array.isArray(payload)?payload:[];
  const models=rows.map(normalizeModel).filter(Boolean);
  check(models.length>0,502,'tuzi-api 没有返回可用模型');
  return models;
 }catch(error){if(error.name==='AbortError')throw new AppError(504,'获取 tuzi-api 模型超时');throw error;}
 finally{clearTimeout(timer);}
}
async function gatewayModels(){
 const {pairs,dedicatedModels}=routing;
 if(!pairs.imageTuzi)return fetchGatewayModels(pairs.tuzi);
 // A missing dedicated model must not silently fall back to the shared pool.
 const [main,images]=await Promise.all([fetchGatewayModels(pairs.tuzi),fetchGatewayModels(pairs.imageTuzi)]);
 const scoped=images.filter(m=>m.kind==='image'&&dedicatedModels.has(m.id));
 check(scoped.length>0,502,'图片专用 tuzi-api 未返回配置的模型');
 return [...main.filter(m=>!dedicatedModels.has(m.id)),...scoped];
}
let museStatus={enabled:false,models:[]},museSync,museChecked=0;
async function inspectMuse(){
 if(!museSync&&Date.now()-museChecked>5000)museSync=Promise.resolve().then(()=>muse.inspect()).then(result=>{museStatus=result;return result;}).finally(()=>{museChecked=Date.now();museSync=null;});
 return museSync||museStatus;
}
const registration=process.env.MUSE_REGISTRATION!=='false',signupCredits=integer(process.env.MUSE_SIGNUP_CREDITS,100,0,1000000);
const signupPerIP=integer(process.env.MUSE_SIGNUP_PER_IP_DAY,5,1,10000),signupPerDay=integer(process.env.MUSE_SIGNUP_PER_DAY,50,1,100000);
const secureCookie=process.env.MUSE_SECURE_COOKIES==='true';
const staticRoot=resolve(process.env.MUSE_STATIC_ROOT||'./dist');
// Reproducible archives share timestamps. Two builds can have equal-size HTML
// pointing at different bundles, so scope validators to this server process.
const staticGeneration=randomBytes(12).toString('hex');
const store=openStore(dataDir);
seedImageChannels(store,routing,modelCatalog);
const existingObject=store.get("SELECT path,bytes FROM assets WHERE path LIKE 'assets/%' LIMIT 1");
if(objectStorage)await verifyStorage(objectStorage,existingObject);
else check(!existingObject,500,'已有桶内素材，请配置 S3 或先执行 --to-local');
await mkdir(config.mediaDir,{recursive:true,mode:0o700});
async function passwordHash(password){const salt=randomBytes(16).toString('hex');return `${salt}:${(await scrypt(password,salt,64)).toString('hex')}`;}
async function verifyPassword(password,encoded){const [salt,want]=encoded.split(':');const got=await scrypt(password,salt,64);const expected=Buffer.from(want,'hex');return got.length===expected.length&&timingSafeEqual(got,expected);}
const dummy=await passwordHash(randomBytes(32).toString('hex'));
if(!store.get('SELECT count(*) n FROM users').n){const initialPassword=process.env.MUSE_ADMIN_PASSWORD||process.env.MUSE_ACCESS_PASSWORD;check(initialPassword?.length>=10,500,'首次启动需配置至少 10 位 MUSE_ADMIN_PASSWORD');store.createUser(process.env.MUSE_ADMIN_USER||process.env.MUSE_ACCESS_USER||'muse',await passwordHash(initialPassword),'admin',integer(process.env.MUSE_INITIAL_CREDITS,2500,0,1000000));}
// A staged upgrade serves its bundle for verification, but must not accept
// writes or dispatch jobs that could be lost if the snapshot is restored.
const upgradeMarker=join(import.meta.dirname,'.muse-upgrade');
let upgrading=existsSync(upgradeMarker);
const worker=createWorker(store,config,routing);
if(!upgrading)worker.recover();
const json=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));};
async function body(req){check(String(req.headers['content-type']).startsWith('application/json'),415,'请发送 JSON 请求');let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;check(length<=29*1024*1024,413,'请求过大');chunks.push(chunk);}try{const x=JSON.parse(Buffer.concat(chunks).toString()||'{}');check(x&&typeof x==='object'&&!Array.isArray(x),400,'无效请求');return x;}catch(e){if(e instanceof AppError)throw e;throw new AppError(400,'JSON 格式错误');}}
const string=(v,label,max=4000,min=1)=>{check(typeof v==='string'&&v.trim().length>=min&&v.length<=max,400,`${label}长度应为 ${min}–${max} 字符`);return v.trim();};
const keyOf=req=>{const key=req.headers['idempotency-key'];check(typeof key==='string'&&/^[a-zA-Z0-9-]{8,100}$/.test(key),400,'需要有效的幂等键');return key;};
function session(req){const token=req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('muse_session='))?.slice(13);if(!token)return null;const s=store.get('SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>?',hash(token),Date.now());if(!s)return null;const u=store.user(s.user_id);return u&&!u.disabled?u:null;}
function cookie(res,token,maxAge=604800){res.setHeader('set-cookie',`muse_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureCookie?'; Secure':''}`);}
const loginAttempts=new Map();
function rateLogin(req){const addr=req.socket.remoteAddress;const t=Date.now();for(const [k,v] of loginAttempts)if(v.expires<t)loginAttempts.delete(k);check(loginAttempts.size<5000||loginAttempts.has(addr),429,'请求过多');const v=loginAttempts.get(addr)||{count:0,expires:t+600000};check(++v.count<=30,429,'登录尝试过多，请 10 分钟后重试');loginAttempts.set(addr,v);}
function safeAsset(a){const {path,user_id,sha256,...rest}=a;return {...rest,url:`/api/assets/${a.id}/file`,downloadUrl:`/api/assets/${a.id}/file?download=1`};}
// State, history and canvas status refresh frequently. Read the page's media
// once, preserving job order and the same projection as the individual endpoint.
function safeJobs(rows){
 if(!rows.length)return [];
 const assets=new Map(rows.map(j=>[j.id,[]]));
 const files=store.all(`SELECT * FROM assets WHERE deleted=0 AND job_id IN (${rows.map(()=>'?').join(',')}) ORDER BY rowid`,...rows.map(j=>j.id));
 for(const file of files)assets.get(file.job_id).push(safeAsset(file));
 return rows.map(j=>{
  const {user_id,idempotency_key,request_hash,provider_endpoint,result,...rest}=j;
  const out=result?JSON.parse(result):null;
  return {...rest,canCancel:j.status==='queued'&&!j.upstream_id&&!result,canResume:worker.canResume(j),
   params:{...JSON.parse(j.params),stagedClip:undefined},result:out?._pendingMedia?null:out,assets:assets.get(j.id)};
 });
}
const safeJob=j=>safeJobs([j])[0];
function snapshot(uid){return {user:store.user(uid),projects:store.all('SELECT * FROM projects WHERE user_id=? ORDER BY created_at DESC',uid),jobs:safeJobs(store.all('SELECT * FROM jobs WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100',uid)),assets:store.all('SELECT * FROM assets WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 200',uid).map(safeAsset),ledger:store.all('SELECT * FROM ledger WHERE user_id=? ORDER BY rowid DESC LIMIT 100',uid),canvases:store.all('SELECT * FROM canvases WHERE user_id=? ORDER BY updated_at DESC',uid).map(c=>({...c,document:JSON.parse(c.document)}))};}
function jobInput(uid,b){
 const kind=b.kind||'image';check(['image','video','agent'].includes(kind),400,'不支持的任务类型');
 let model=kind==='video'?config.videoModel:kind==='agent'?config.agentModel:config.imageModel;
 if(b.model!==undefined)model=string(b.model,'模型',200);
 const p=store.owned('projects',uid,b.projectId);check(!p.archived,409,'项目已归档');
 const prompt=string(b.prompt,'提示词',kind==='image'?4000:kind==='video'?6000:24000),params={};
 check(b.provider===undefined||['new-api','muse'].includes(b.provider),400,'未知模型渠道');
 const refs=b.assetIds??(b.assetId?[b.assetId]:[]);
 check(Array.isArray(refs)&&refs.every(x=>typeof x==='string'),400,'参考素材无效');
 if(b.provider==='muse'){
  checkUnsupported(b);
  check(museStatus.enabled&&museStatus.online,503,'Muse 服务未就绪');
  const cap=museStatus.models.find(x=>x.kind===kind&&(!b.model||x.id===b.model));
  check(cap,400,'Muse 未公布该模型或密钥没有权限');
  check(b.size===undefined||b.size==='auto',400,'Muse 暂未验证精确图片尺寸');
  check(refs.length<=(cap.maxReferences??0),400,'Muse 模型不支持该参考图数量');
  let bytes=0;
  for(const aid of refs){const a=store.owned('assets',uid,aid);check(!a.deleted&&a.project_id===p.id&&a.mime.startsWith('image/'),400,'参考图不可用或不属于当前项目');bytes+=a.bytes;}
  check(bytes<=30*1024*1024,413,'Muse 参考素材总大小最多 30 MB');
  Object.assign(params,{provider:'muse',referenceLimit:cap.maxReferences??0});
  if(refs.length)params.assetIds=refs;
  for(const [key,allowed] of [['ratio',cap.ratios],['duration',cap.durations],['resolution',cap.resolutions]]){
   if(b[key]===undefined||b[key]==='auto')continue;check(allowed?.includes(b[key]),400,'Muse 不支持该参数 '+key);params[key]=b[key];
  }
  return {kind,model:cap.id,prompt,params,projectId:p.id,cost:prices[kind]};
 }
 const route=kind==='image'?imageRoute(model):routing.pairs.tuzi;
 check(route.fingerprint&&route.key&&model,503,'该能力尚未配置');
 try{ensureSelectable(modelCatalog,kind,model);}catch(error){throw new AppError(400,error.message);}
 if(kind==='image'){
  const cap=modelCapabilities(model,'image');check(cap,503,'该图片模型尚未配置尺寸能力');
  // Keep omitted legacy requests stable for idempotency; new clients send auto explicitly.
  params.size=b.size??'1024x1024';check(cap.sizes.some(s=>s.value===params.size),400,'当前图片模型不支持该尺寸');
  referenceAssets(store,uid,p.id,refs,{max:model==='gpt-image-2'?4:1,video:false});
  if(refs.length===1)params.assetId=refs[0];
  if(refs.length>1)params.assetIds=refs;
 }
 if(kind==='video'){
  if(refs.length){
   check(model==='MiniMax-H3',400,'当前视频模型不支持参考素材');
   const sources=referenceAssets(store,uid,p.id,refs);
   if(sources.some(a=>a.mime==='video/mp4')){
    check(referenceVideoModel,400,'原视频参考需要配置 Seedance 2.5，当前只能使用图片参考');
    check(!b.model,400,'MP4 参考请选默认自动路由，或移除固定模型');
    model=referenceVideoModel;
   }
   params.assetIds=refs;
  }
  const cap=modelCapabilities(model===SEEDANCE?config.videoModel:model,'video');check(cap,503,'当前视频模型尚未配置能力');
  params.duration=b.duration===undefined||b.duration==='auto'?cap.defaults.duration:b.duration;
  params.ratio=b.ratio===undefined||b.ratio==='auto'?cap.defaults.ratio:b.ratio;
  check(Number.isInteger(params.duration)&&cap.durations.includes(params.duration),400,'当前视频模型支持 4–15 整数秒');
  check(cap.ratios.includes(params.ratio),400,'当前文生视频不支持该比例');
  if(model===SEEDANCE){
   check(['auto','768P','720p','480p',undefined].includes(b.resolution),400,'原视频参考支持 480p 和 720p，请调整清晰度');
   params.resolution=b.resolution==='480p'?'480p':'720p';
  }
  // Missing resolution is the pre-existing 768P contract; do not alter legacy hashes.
  if(model!==SEEDANCE&&b.resolution!==undefined){params.resolution=b.resolution==='auto'?cap.defaults.resolution:b.resolution;check(cap.resolutions.includes(params.resolution),400,'当前视频模型不支持该清晰度');}
 }
 return {kind,model,prompt,params,projectId:p.id,cost:prices[kind]};
}
function enqueue(uid,inputs,key,expectedCost){const total=inputs.reduce((s,x)=>s+x.cost,0);check(Number.isInteger(expectedCost)&&expectedCost===total,409,'价格已变化，请刷新后确认任务预算');const reserved=new Map();const prepared=inputs.map(input=>{const provider=routing.provider(input.kind,input.params.provider);if(provider==='local')return {...input,provider};const plan=input.kind==='image'&&provider==='tuzi'?imageChannelPlan(store,routing,input.model,reserved):null;check(!plan||plan.primary,503,'没有启用且已配置的匹配图片渠道');const route=plan?.primary?routing.pairs[plan.primary.binding]:routing.destination(provider,input.kind,input.model);check(route?.fingerprint&&route?.key,503,'没有启用且已配置的匹配渠道');return {...input,provider:plan?.primary?.provider||provider,providerEndpoint:route.fingerprint,channelId:plan?.primary?.id,candidates:plan?.candidates?.map(c=>c.id)||[]};});const jobs=store.enqueue(uid,prepared,key,hash(JSON.stringify(inputs)),(jid,item)=>store.bindImageRoute(jid,item));worker.pump();return {jobs:safeJobs(jobs.map(j=>store.get('SELECT * FROM jobs WHERE id=?',j.id))),cost:total};}
const validateCanvas=doc=>validateGraph(doc,modelCapabilities(config.imageModel,'image'));
function saveCanvas(c,doc,version){
 check(version===c.version,409,'画布已在另一窗口修改，请刷新');
 check(!store.owned('projects',c.user_id,c.project_id).archived,409,'项目已归档');
 const saved=store.run('UPDATE canvases SET document=?,version=version+1,updated_at=? WHERE id=? AND version=?',JSON.stringify(doc),now(),c.id,version);
 check(saved.changes===1,409,'画布已在另一窗口修改，请刷新');
 return {...store.owned('canvases',c.user_id,c.id),document:doc};
}
const staticTypes={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.jpg':'image/jpeg','.jpeg':'image/jpeg',
 '.png':'image/png','.webp':'image/webp','.woff2':'font/woff2'};
const server=http.createServer(async(req,res)=>{
 res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','same-origin');res.setHeader('x-frame-options','DENY');
 try{
  const url=new URL(req.url,'http://localhost'),path=url.pathname,method=req.method;
  if(upgrading&&!existsSync(upgradeMarker)){
   worker.recover();
   upgrading=false;
  }
  if(method==='GET'&&path==='/healthz')return json(res,200,{status:'ok',schema:STUDIO_SCHEMA,...(upgrading?{upgrading:true}:{})});
  if(upgrading&&path.startsWith('/api/'))return json(res,503,{error:{message:'工作区正在升级，请稍后刷新'}});
  if(!['GET','HEAD','OPTIONS'].includes(method)){
   check(req.headers['x-muse-request']==='1',403,'请求缺少安全标记');
   if(req.headers.origin){const origin=new URL(req.headers.origin);check(origin.host===req.headers.host,403,'不允许跨站请求');}
  }
  if(path==='/api/auth/options'&&method==='GET')return json(res,200,{registration,signupCredits,billingMode:'test'});
  if(path==='/api/auth/register'&&method==='POST'){
   check(registration,403,'注册暂未开放');rateLogin(req);const b=await body(req),username=string(b.username,'账号',32,2);check(/^[a-zA-Z0-9_-]+$/.test(username),400,'账号只允许字母、数字、下划线和横线');const encoded=await passwordHash(string(b.password,'密码',128,10));const u=store.createUser(username,encoded,'member',signupCredits,{bucket:hash(req.socket.remoteAddress),limit:signupPerIP,globalLimit:signupPerDay});const token=randomBytes(32).toString('hex');store.run('INSERT INTO sessions VALUES(?,?,?)',hash(token),u.id,Date.now()+604800000);cookie(res,token);return json(res,201,{user:u});
  }
  if(path==='/api/auth/login'&&method==='POST'){
   rateLogin(req);const b=await body(req);const username=string(b.username,'账号',32,2),password=string(b.password,'密码',128,1);const u=store.get('SELECT * FROM users WHERE username=?',username);const valid=await verifyPassword(password,u?.password_hash||dummy);check(valid&&u&&!u.disabled,401,'账号或密码不正确');
   const token=randomBytes(32).toString('hex');store.run('DELETE FROM sessions WHERE expires_at<?',Date.now());store.run('INSERT INTO sessions VALUES(?,?,?)',hash(token),u.id,Date.now()+604800000);cookie(res,token);return json(res,200,{user:store.user(u.id)});
  }
  if(path==='/api/auth/logout'&&method==='POST'){const token=req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('muse_session='))?.slice(13);if(token)store.run('DELETE FROM sessions WHERE token_hash=?',hash(token));cookie(res,'',0);return json(res,200,{ok:true});}
  if(path.startsWith('/api/')){
   const user=session(req);check(user,401,'请先登录');const uid=user.id;
   if(path==='/api/auth/password'&&method==='POST'){
    const b=await body(req);const old=store.get('SELECT password_hash FROM users WHERE id=?',uid);check(await verifyPassword(string(b.currentPassword,'原密码',128),old.password_hash),403,'原密码不正确');const next=await passwordHash(string(b.password,'新密码',128,10));store.tx(()=>{store.run('UPDATE users SET password_hash=? WHERE id=?',next,uid);store.run('DELETE FROM sessions WHERE user_id=?',uid);});cookie(res,'',0);return json(res,200,{ok:true});
   }
   if(path==='/api/config'&&method==='GET'){const models=publicModels(false);return json(res,200,{provider:routing.imageProvider,configured:Boolean(imageRoute(config.imageModel).fingerprint&&imageRoute(config.imageModel).key&&modelCatalog.models.some(m=>m.id===config.imageModel&&m.enabled&&m.available)),imageModel:config.imageModel,agentModel:config.baseUrl&&config.apiKey?config.agentModel:'',videoModel:config.videoModel,referenceVideoModel,...(user.role==='admin'?{gatewayAdminUrl:gatewayAdmin}:{}),models:models.byKind,capabilities:{image:modelCapabilities(config.imageModel,'image'),video:modelCapabilities(config.videoModel,'video')},prices,billingMode:'test',storageLimit:config.storageLimit,version:'0.2.0',registration,signupCredits});}
   if(path==='/api/state'&&method==='GET')return json(res,200,snapshot(uid));
   if(path==='/api/projects'&&method==='POST'){const b=await body(req);check(store.get('SELECT count(*) n FROM projects WHERE user_id=?',uid).n<100,400,'最多 100 个项目');const pid=id();store.run('INSERT INTO projects VALUES(?,?,?,?,?)',pid,uid,string(b.name,'项目名称',80),0,now());return json(res,201,store.owned('projects',uid,pid));}
   let match=path.match(/^\/api\/projects\/([^/]+)$/);
   if(match&&method==='PATCH'){store.owned('projects',uid,match[1]);const b=await body(req);if(b.name!==undefined)store.run('UPDATE projects SET name=? WHERE id=?',string(b.name,'项目名称',80),match[1]);if(b.archived!==undefined)store.run('UPDATE projects SET archived=? WHERE id=?',b.archived?1:0,match[1]);return json(res,200,store.owned('projects',uid,match[1]));}
   if(path==='/api/muse'&&method==='GET')return json(res,200,await inspectMuse());
   if(path==='/api/models'&&method==='GET')return json(res,200,publicModels(false));
   if((path==='/api/jobs'||path==='/api/generations')&&method==='POST'){const b=await body(req);if(b.provider==='muse')await inspectMuse();return json(res,202,enqueue(uid,[jobInput(uid,b)],keyOf(req),b.expectedCost));}
   if(path==='/api/jobs/batch'&&method==='POST'){const b=await body(req);check(Array.isArray(b.items)&&b.items.length>=1&&b.items.length<=4,400,'每批 1–4 张');return json(res,202,enqueue(uid,b.items.map(x=>jobInput(uid,{...x,kind:'image',projectId:b.projectId})),keyOf(req),b.expectedCost));}
   if(path==='/api/jobs'&&method==='GET'){const offset=Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0));return json(res,200,safeJobs(store.all('SELECT * FROM jobs WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100 OFFSET ?',uid,offset)));}
   match=path.match(/^\/api\/(?:jobs|generations)\/([^/]+)(?:\/(cancel|resume|execute))?$/);
   if(match){const j=store.owned('jobs',uid,match[1]);
    if(method==='GET'&&!match[2])return json(res,200,safeJob(j));
    if(method==='POST'&&match[2]==='cancel'){check(j.status==='queued'&&!j.upstream_id&&!j.result,409,'只有尚未提交的任务可以取消');return json(res,200,safeJob(store.settle(j.id,'cancelled','用户取消排队任务')));}
    if(method==='POST'&&match[2]==='resume'){worker.resume(j.id);return json(res,200,{ok:true});}
    if(method==='POST'&&match[2]==='execute'){const b=await body(req),result=j.result?JSON.parse(j.result):null;check(j.kind==='agent'&&j.status==='succeeded'&&result?.plan?.length,409,'该任务没有可执行的图片计划');return json(res,202,enqueue(uid,result.plan.map(p=>jobInput(uid,{kind:'image',projectId:j.project_id,prompt:p.prompt})),`plan-${j.id}`,b.expectedCost));}
   }
   if(path==='/api/assets'&&method==='GET'){const offset=Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0));return json(res,200,store.all('SELECT * FROM assets WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100 OFFSET ?',uid,offset).map(safeAsset));}
   if(path==='/api/assets'&&method==='POST'){
    const b=await body(req),p=store.owned('projects',uid,b.projectId);check(!p.archived,409,'项目已归档');check(typeof b.data==='string'&&b.data.length<=IMAGE_LIMIT*1.4&&/^[A-Za-z0-9+/]+={0,2}$/.test(b.data),400,'上传格式不合法');const name=string(b.name,'文件名',100);const kind=['image','video','audio'].includes(b.kind)?b.kind:'image';
    const file=await saveMedia(config.mediaDir,Buffer.from(b.data,'base64'),name,kind,config.objectStorage);
    try{
     if(kind==='audio')await withLocalMedia(config.mediaDir,file,config.objectStorage,path=>validateAudio(path,file.mime));
     if(kind==='video')await withLocalMedia(config.mediaDir,file,config.objectStorage,videoDuration);
     store.tx(()=>{const used=store.get('SELECT COALESCE(sum(bytes),0) n FROM assets WHERE user_id=?',uid).n;check(used+file.bytes<=config.storageLimit,413,'资产空间不足');store.run('INSERT INTO assets(id,user_id,project_id,name,mime,bytes,sha256,path,created_at) VALUES(?,?,?,?,?,?,?,?,?)',file.id,uid,p.id,file.name,file.mime,file.bytes,file.sha256,file.path,now());});}catch(e){await discardMedia(config.mediaDir,[file],config.objectStorage);throw e;}
    return json(res,201,safeAsset(store.owned('assets',uid,file.id)));
   }
   match=path.match(/^\/api\/assets\/([^/]+)(?:\/(file))?$/);
   if(match){const a=store.owned('assets',uid,match[1]);
    if(method==='PATCH'&&!match[2]){const b=await body(req);if(b.name!==undefined)store.run('UPDATE assets SET name=? WHERE id=?',string(b.name,'资产名称',100),a.id);if(b.deleted){
     const used=store.get("SELECT 1 FROM canvases c,json_each(c.document,'$.nodes') n WHERE c.user_id=? AND json_extract(n.value,'$.assetId')=? LIMIT 1",uid,a.id);
     const waiting=store.get("SELECT 1 FROM jobs WHERE user_id=? AND status IN ('running','queued','uncertain') AND (json_extract(params,'$.assetId')=? OR EXISTS(SELECT 1 FROM json_each(jobs.params,'$.assetIds') WHERE value=?) OR EXISTS(SELECT 1 FROM json_each(jobs.params,'$.generatedRefs') WHERE value=?)) LIMIT 1",uid,a.id,a.id,a.id);
     check(!used&&!waiting,409,'素材仍被画布或任务引用，请先解除引用');
    }if(b.deleted!==undefined)store.run('UPDATE assets SET deleted=? WHERE id=?',b.deleted?1:0,a.id);return json(res,200,safeAsset(store.owned('assets',uid,a.id)));}
    if(['GET','HEAD'].includes(method)&&match[2])return await serveAsset(req,res,a,url.searchParams.has('download'),config);
   }
   if(path==='/api/ledger'&&method==='GET'){const offset=Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0));return json(res,200,store.all('SELECT * FROM ledger WHERE user_id=? ORDER BY rowid DESC LIMIT 100 OFFSET ?',uid,offset));}
   if(path==='/api/canvases'&&method==='POST'){const b=await body(req);store.owned('projects',uid,b.projectId);check(store.get('SELECT count(*) n FROM canvases WHERE user_id=?',uid).n<100,400,'最多 100 张画布');const cid=id(),doc=validateCanvas(b.document||{nodes:[],edges:[]});store.run('INSERT INTO canvases VALUES(?,?,?,?,?,?,?)',cid,uid,b.projectId,string(b.name,'画布名称',80),JSON.stringify(doc),1,now());return json(res,201,{...store.owned('canvases',uid,cid),document:doc});}
   match=path.match(/^\/api\/canvases\/([^/]+)(?:\/(run|preview|tools|direct|events|status|control|film|history))?$/);
   if(match){const c=store.owned('canvases',uid,match[1]);
    if(method==='GET'&&!match[2])return json(res,200,{...c,document:JSON.parse(c.document)});
    if(method==='GET'&&match[2]==='history'){
     const revision=url.searchParams.get('version');
     if(revision){
      const prior=store.get('SELECT document FROM canvas_revisions WHERE canvas_id=? AND version=?',c.id,Number(revision));
      check(prior,404,'版本不存在');return json(res,200,{version:Number(revision),document:JSON.parse(prior.document)});
     }
     return json(res,200,{revisions:store.all('SELECT version,created_at FROM canvas_revisions WHERE canvas_id=? ORDER BY version DESC',c.id),previews:store.all('SELECT version,tools,created_at FROM canvas_tool_audit WHERE canvas_id=? ORDER BY rowid DESC LIMIT 80',c.id)});
    }
    if(method==='GET'&&match[2]==='film')return await exportFilm(store,c,JSON.parse(c.document),res,config.mediaDir,url.searchParams.get('timeline'),config.objectStorage);
    if(method==='PATCH'&&!match[2]){const b=await body(req);return json(res,200,saveCanvas(c,validateCanvas(b.document),b.version));}
    if(method==='GET'&&match[2]==='events'){
     let pending,flushTimer;
     const send=event=>{
      if(res.destroyed||res.writableEnded)return;
      if(res.writableNeedDrain||session(req)?.id!==uid){res.end();return;}
      res.write('data: '+JSON.stringify(event)+'\n\n');
     };
     const unsubscribe=worker.subscribe(c.id,event=>{
      if(event.preview){
       pending=event;
       flushTimer??=setTimeout(()=>{flushTimer=null;send(pending);},50);
      }else{
       if(pending?.jobId===event.jobId){clearTimeout(flushTimer);flushTimer=null;}
       send(event);
      }
     });
     check(unsubscribe,429,'画布订阅过多，请稍后再试');
     res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store, no-transform','x-accel-buffering':'no'});
     send({cid:c.id,ready:true});
     const heartbeat=setInterval(()=>send({heartbeat:true}),15000);
     res.once('close',()=>{unsubscribe();clearTimeout(flushTimer);clearInterval(heartbeat);});
     return;
    }
    if(method==='GET'&&match[2]==='status'){
     const rows=canvasJobs(store,c),document=JSON.parse(c.document);
     const changed=url.searchParams.has('version')&&Number(url.searchParams.get('version'))!==c.version;
     // Old results stay visible even after many newer director turns or reruns.
     const remaining=new Set(document.nodes.filter(n=>n.type==='video'||n.type==='image').map(n=>n.id));
     const visible=new Set([...rows.slice(0,100),...rows.filter(j=>j.kind==='agent').slice(0,50)]);
     const paused=new Set();
     for(const row of rows){
      const p=JSON.parse(row.params);
      if(remaining.delete(p.nodeId)||['running','queued'].includes(row.status))visible.add(row);
      if(p.paused&&row.status==='queued')paused.add(p.runId);
     }
     return json(res,200,{...(changed?{canvas:{...c,document}}:{}),paused:[...paused],stale:canvasStaleIds(document,rows),jobs:safeJobs(rows.filter(j=>visible.has(j)))});
    }
    if(method==='POST'&&match[2]==='control'){
     const b=await body(req);check(typeof b.runId==='string'&&['pause','resume','cancel'].includes(b.action),400,'工作流指令无效');
     const rows=canvasJobs(store,c).filter(j=>JSON.parse(j.params).runId===b.runId);
     check(rows.length,404,'工作流运行不存在');let changed=0;
     for(const j of rows.filter(j=>j.status==='queued')){
      if(b.action==='cancel')store.settle(j.id,'cancelled','用户取消尚未提交的工作流任务');
      else store.run("UPDATE jobs SET params=json_set(params,'$.paused',?),updated_at=? WHERE id=?",b.action==='pause'?1:0,now(),j.id);
      changed++;
     }
     worker.pump();return json(res,200,{changed,running:rows.filter(j=>j.status==='running').length});
    }
    if(method==='POST'&&['preview','run','tools','direct'].includes(match[2])){
     const b=await body(req);
     if(['preview','run'].includes(match[2])||b.provider==='muse')await inspectMuse();
     const current=store.owned('canvases',uid,c.id),doc=validateCanvas(JSON.parse(current.document));
     const directHash=match[2]==='direct'?digest([c.id,b.version,b.instruction,b.selected,b.provider,b.autoApply,b.expectedCost,...(b.assetIds!==undefined?[b.assetIds]:[]),...(b.model!==undefined&&b.provider!=='muse'&&b.provider!=='local'?[{model:b.model}]:[])]):null;
     if(directHash){
      const prior=store.get('SELECT * FROM jobs WHERE user_id=? AND idempotency_key=?',uid,keyOf(req));
      if(prior){
       check(JSON.parse(prior.params).directHash===directHash,409,'幂等键已用于不同请求');
       return json(res,202,{jobs:[safeJob(prior)],cost:prior.cost});
      }
     }
     if(match[2]!=='run')check(b.version===current.version,409,'请先保存当前画布');
     if(match[2]==='tools'){
      const next=graphTools(doc,b.operations,validateCanvas);
      for(const node of next.nodes.filter(n=>n.assetId)){const asset=store.owned('assets',uid,node.assetId);check(asset.project_id===c.project_id&&!asset.deleted,400,'素材不属于当前项目或已删除');}
      store.run('INSERT INTO canvas_tool_audit VALUES(?,?,?,?,?,?,?)',id(),uid,c.id,c.version,JSON.stringify(b.operations.map(x=>x.tool)),digest(next),now());
      return json(res,200,{document:next});
     }
     if(match[2]==='direct'){
      const instruction=string(b.instruction,'导演指令',4000);
      check(b.selected===undefined||Array.isArray(b.selected)&&b.selected.length<=100&&b.selected.every(x=>doc.nodes.some(n=>n.id===x)),400,'选中节点无效');
      const selected=new Set(b.selected??[]),local=b.provider==='local';
      check(!store.owned('projects',uid,c.project_id).archived,409,'项目已归档');
      const input=local?{kind:'agent',model:'本地指令',prompt:instruction,params:{provider:'local'},projectId:c.project_id,cost:0}
       :jobInput(uid,{kind:'agent',provider:b.provider,model:b.provider==='muse'?undefined:b.model,projectId:c.project_id,prompt:instruction});
      if(b.assetIds!==undefined){
       const assets=referenceAssets(store,uid,c.project_id,b.assetIds);
       check(assets.length>0&&b.autoApply===true,400,'请附加素材并启用同步到画布');
       check(b.provider!=='muse',400,'当前 Muse 导演不支持附件，请切换到默认导演模型');
       input.params.assetIds=b.assetIds;
       input.params.attachments=attachmentContext(doc,assets);
       check(doc.nodes.length+input.params.attachments.filter(a=>!doc.nodes.some(n=>n.id===a.id)).length<=240,400,'画布节点已满');
      }
      const recent=canvasJobs(store,c).filter(j=>j.kind==='agent'&&JSON.parse(j.params).director);
      check(!recent.some(j=>['queued','running'].includes(j.status)),409,'请等待当前导演任务完成');
      const history=recent.filter(j=>j.status==='succeeded').slice(0,5).reverse().map(j=>{
       const result=JSON.parse(j.result);
       return {instruction:j.prompt.slice(0,1200),response:result.text.slice(0,2400),execution:result.execution?.state??'preview'};
      });
      Object.assign(input.params,{director:true,...(b.live===true&&!local&&b.provider!=='muse'?{live:true}:{}),autoApply:b.autoApply===true,directHash,selected:[...selected],canvasId:c.id,canvasVersion:current.version,
       ...(!local?{context:directorContext(doc,selected),history}:{})});
      return json(res,202,enqueue(uid,[input],keyOf(req),b.expectedCost));
     }
     const options={nodeIds:b.nodeIds,downstream:b.downstream===true,force:b.force===true};
     const isRun=match[2]==='run',key=isRun?keyOf(req):null,rid=isRun?runKey(uid,c.id,key):null;
     const requestHash=digest([b.version,options,b.expectedCost]);
     if(isRun){
      const old=canvasJobs(store,c).filter(j=>JSON.parse(j.params).runId===rid);
      if(old.length){check(old.every(j=>JSON.parse(j.params).runRequest===requestHash),409,'幂等键已用于不同运行');return json(res,202,{runId:rid,jobs:safeJobs(old.reverse()),cost:old.reduce((n,j)=>n+j.cost,0)});}
     }
     check(b.version===current.version,409,'请先保存当前画布');
     const plan=canvasPlan(store,current,doc,options,jobInput);
     if(!isRun)return json(res,200,{cost:plan.cost,nodes:plan.nodes,cached:plan.cached,...(plan.inputs.some(i=>i.model===SEEDANCE)?{referenceVideoModel:SEEDANCE,referenceResolutions:[...new Set(plan.inputs.filter(i=>i.model===SEEDANCE).map(i=>i.params.resolution))]}:{}),...(b.includePrompts?{prompts:plan.inputs.map(i=>({id:i.params.nodeId,prompt:i.prompt}))}:{})});
     for(const input of plan.inputs)Object.assign(input.params,{runId:rid,runRequest:requestHash});
     if(!plan.inputs.length){check(b.expectedCost===0,409,'费用已变化，请重算预算');return json(res,202,{jobs:[],cost:0,cached:plan.cached});}
     return json(res,202,{...enqueue(uid,plan.inputs,key,b.expectedCost),runId:rid,cached:plan.cached});
    }
   }
   if(path.startsWith('/api/admin/')){
    const isAdmin=user.role==='admin';
    check(isAdmin||user.role==='operator',403,'需要管理员或运营权限');
    const supportBody=async()=>{
     const b=await body(req),current=session(req);
     check(current?.id===uid&&current.role===user.role,403,'权限已变化，请重新登录');
     return b;
    };
    if(path==='/api/admin/users'&&method==='GET')return json(res,200,store.all('SELECT id,username,role,disabled,credits,held,created_at FROM users WHERE ? OR role=? ORDER BY created_at',isAdmin?1:0,'member'));
    if(path==='/api/admin/users'&&method==='POST'){check(user.role==='admin',403,'只有管理员可以创建账号');const b=await body(req),username=string(b.username,'账号',32,2);check(/^[a-zA-Z0-9_-]+$/.test(username),400,'账号只允许字母、数字、下划线和横线');check(!store.get('SELECT id FROM users WHERE username=?',username),409,'账号已存在');const amount=Number(b.credits||0);check(Number.isSafeInteger(amount)&&amount>=0&&amount<=1000000,400,'额度无效');return json(res,201,store.createUser(username,await passwordHash(string(b.password,'密码',128,10)),'member',amount));}
    match=path.match(/^\/api\/admin\/users\/([^/]+)(?:\/(credits))?$/);
    if(match){const b=await supportBody(),target=store.user(match[1]);check(target,404,'用户不存在');
     if(method==='POST'&&match[2]==='credits'){if(user.role==='operator')check(target.role==='member',403,'运营只能调整平台用户积分');const amount=Number(b.amount);check(Number.isSafeInteger(amount)&&amount>0&&amount<=1000000,400,'额度必须为 1–1000000 的整数');return json(res,200,store.grant(target.id,amount,keyOf(req),uid,string(b.note,'发放说明',200)));}
     if(method==='PATCH'&&!match[2]){
      if(b.role!==undefined){check(user.role==='admin',403,'只有管理员可以调整角色');check(target.id!==uid&&target.role!=='admin',403,'不能调整当前账号或其他管理员的角色');check(['member','operator'].includes(b.role),400,'角色无效');store.tx(()=>{store.run('UPDATE users SET role=? WHERE id=?',b.role,target.id);store.run('DELETE FROM sessions WHERE user_id=?',target.id);});return json(res,200,store.user(target.id));}
      if(user.role==='operator')check(target.role==='member',403,'运营只能管理平台用户');check(target.id!==uid&&target.role!=='admin',403,'不能停用当前账号或管理员');check(typeof b.disabled==='boolean',400,'缺少账号状态');store.tx(()=>{store.run('UPDATE users SET disabled=? WHERE id=?',b.disabled?1:0,target.id);store.run('DELETE FROM sessions WHERE user_id=?',target.id);});return json(res,200,store.user(target.id));
     }
    }
    if(path==='/api/admin/uncertain'&&method==='GET'){
     if(!isAdmin)return json(res,200,store.all(`SELECT j.id,j.upstream_id,j.model,j.cost,j.created_at,u.username
      FROM jobs j JOIN users u ON u.id=j.user_id WHERE u.role='member' AND j.status='uncertain'
      ORDER BY j.created_at LIMIT 100`));
     return json(res,200,safeJobs(store.all("SELECT * FROM jobs WHERE status='uncertain' ORDER BY created_at LIMIT 100")));
    }
    match=path.match(/^\/api\/admin\/jobs\/([^/]+)\/release$/);
    if(match&&method==='POST'){
     const b=await supportBody(),j=store.get('SELECT * FROM jobs WHERE id=?',match[1]);
     if(!isAdmin)check(j&&store.user(j.user_id)?.role==='member',403,'运营只能核对平台用户任务');
     check(j?.status==='uncertain',409,'任务不在待核对状态');
     const note=string(b.note,'核对说明',300,5);
     store.settle(j.id,'failed',(isAdmin?'管理员':'运营')+'核对后释放测试额度：'+note,null,[],uid);
     return json(res,200,{ok:true});
    }
    check(isAdmin,403,'需要管理员权限');
    if(path==='/api/admin/channels'&&method==='GET')return json(res,200,{suppliers:store.supplierRows(),channels:channelView(store,routing),models:modelCatalog.models.filter(model=>model.kind==='image'&&model.enabled&&model.available&&model.capability).map(model=>model.id),metrics:imageMetrics(store)});
    if(path==='/api/admin/channels/sync'&&method==='POST'){
     seedImageChannels(store,routing,modelCatalog);
     const results=await Promise.all(store.channelRows().map(async channel=>{const route=routing.pairs[channel.binding];if(!route?.base||!route?.key){store.recordChannel(channel.id,false,'服务端地址或密钥未配置');return;}try{await fetchGatewayModels(route);store.recordChannel(channel.id,true);}catch(error){store.recordChannel(channel.id,false,error.message);}}));
     return json(res,200,{suppliers:store.supplierRows(),channels:channelView(store,routing),models:modelCatalog.models.filter(model=>model.kind==='image'&&model.enabled&&model.available&&model.capability).map(model=>model.id),metrics:imageMetrics(store)});
    }
    if(path==='/api/admin/metrics'&&method==='GET')return json(res,200,imageMetrics(store));
    match=path.match(/^\/api\/admin\/suppliers\/([^/]+)$/);
    if(match&&method==='PATCH'){const b=await body(req);check(typeof b.enabled==='boolean',400,'供应商状态无效');store.updateSupplier(match[1],b.enabled);return json(res,200,{suppliers:store.supplierRows(),channels:channelView(store,routing)});}
    match=path.match(/^\/api\/admin\/channels\/([^/]+)$/);
    if(match&&method==='PATCH'){
     const b=await body(req),patch={};
     for(const key of ['enabled','priority','weight','concurrency','cooldown','mode'])if(b[key]!==undefined)patch[key]=b[key];
     if(patch.enabled!==undefined)check(typeof patch.enabled==='boolean',400,'渠道状态无效');
     if(patch.priority!==undefined)check(Number.isInteger(patch.priority)&&patch.priority>=0&&patch.priority<=10000,400,'优先级无效');
     if(patch.weight!==undefined)check(Number.isInteger(patch.weight)&&patch.weight>=1&&patch.weight<=1000,400,'权重无效');
     if(patch.concurrency!==undefined)check(Number.isInteger(patch.concurrency)&&patch.concurrency>=1&&patch.concurrency<=1000,400,'并发上限无效');
     if(patch.cooldown!==undefined)check(Number.isInteger(patch.cooldown)&&patch.cooldown>=5&&patch.cooldown<=86400,400,'冷却时间无效');
     if(patch.mode!==undefined)check(['both','generation','edit'].includes(patch.mode),400,'渠道模式无效');
     if(b.models!==undefined){check(Array.isArray(b.models)&&b.models.length<=100&&b.models.every(model=>typeof model==='string'&&model.length<=200),400,'模型清单无效');patch.models=b.models;patch.models_locked=1;}
     const updated=store.updateChannel(match[1],patch);return json(res,200,{updated:channelView(store,routing).find(row=>row.id===updated.id),channels:channelView(store,routing)});
    }
    if(path==='/api/admin/models'&&method==='GET')return json(res,200,publicModels(true));
    if(path==='/api/admin/models/sync'&&method==='POST'){
     const models=await gatewayModels();
     const existing=new Set(models.map(m=>m.id));
     check(Object.values(modelCatalog.defaults).every(id=>!id||existing.has(id)),502,'tuzi-api Key 未返回当前配置的默认模型，请检查 Key 模型权限');
     modelCatalog=saveCatalog(dataDir,mergeModels(modelCatalog,models));applyModelDefaults();seedImageChannels(store,routing,modelCatalog);return json(res,200,{...publicModels(true),synced:models.length});
    }
    if(path==='/api/admin/models/test'&&method==='POST'){
     const b=await body(req),models=await gatewayModels(),idValue=string(b.model,'模型',200),found=models.find(m=>m.id===idValue);
     check(found,404,'tuzi-api 未返回该模型');return json(res,200,{ok:true,model:found.id,kind:found.kind,capability:found.capability,checkedAt:new Date().toISOString()});
    }
    if(path==='/api/admin/models/defaults'&&method==='PATCH'){
     const b=await body(req),next={...modelCatalog.defaults};
     for(const kind of ['agent','image','video'])if(b[kind]!==undefined){const value=string(b[kind],kind+'默认模型',200);try{ensureSelectable(modelCatalog,kind,value);}catch(error){throw new AppError(400,error.message);}next[kind]=value;}
     modelCatalog=saveCatalog(dataDir,{...modelCatalog,defaults:next});applyModelDefaults();return json(res,200,publicModels(true));
    }
    match=path.match(/^\/api\/admin\/models\/([^/]+)$/);
    if(match&&method==='PATCH'){
     const b=await body(req),modelId=decodeURIComponent(match[1]),row=modelCatalog.models.find(m=>m.id===modelId);check(row,404,'模型不存在');
     if(b.enabled!==undefined){check(typeof b.enabled==='boolean',400,'模型状态无效');if(!b.enabled&&Object.values(modelCatalog.defaults).includes(modelId))throw new AppError(409,'默认模型不能停用，请先切换默认模型');}
     modelCatalog=saveCatalog(dataDir,{...modelCatalog,models:modelCatalog.models.map(m=>m.id===modelId?{...row,enabled:b.enabled??row.enabled}:m)});return json(res,200,publicModels(true));
    }

   }
   throw new AppError(404,'接口不存在');
  }
  check(method==='GET'||method==='HEAD',405,'不支持的方法');
  let requested;try{requested=decodeURIComponent(path);}catch{throw new AppError(400,'路径错误');}
  const file=resolve(staticRoot,'.'+requested);check(file===staticRoot||file.startsWith(staticRoot+sep),403,'禁止访问');
  let target=file,info;
  try{info=await stat(file);}catch(e){
   if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;
   check(!extname(path),404,'文件不存在');
  }
  if(!info?.isFile()){target=join(staticRoot,'index.html');info=await stat(target);}
  const type=staticTypes[extname(target)]||'application/octet-stream';
  const hashed=/^\/assets\/[^/]+-[\w-]{8,}\.(css|js)$/.test(requested);
  const etag='W/"'+staticGeneration+'-'+info.size+'-'+info.mtimeMs+'"';
  res.setHeader('etag',etag);
  res.setHeader('cache-control',hashed?'public, max-age=31536000, immutable':'no-cache');
  if(req.headers['if-none-match']===etag){res.writeHead(304);return res.end();}
  res.writeHead(200,{'content-type':type,'content-length':info.size});
  if(method==='HEAD')return res.end();
  await pipeline(createReadStream(target),res);
 }catch(e){if(res.headersSent)return res.destroy();const status=e.status||500;console.error(JSON.stringify({event:'http_error',status,message:status===500?e.message:undefined}));json(res,status,{error:{message:status===500?'服务暂时不可用':e.message}});}
});
server.requestTimeout=60000;
server.listen(config.port,process.env.MUSE_BIND||'0.0.0.0',()=>console.log(`MUSE 0.2 listening on ${config.port}; schema ${STUDIO_SCHEMA}; persistent data ${dataDir}`));
process.on('SIGTERM',()=>{worker.stop();server.close();setTimeout(()=>process.exit(0),1000).unref();});
