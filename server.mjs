import http from 'node:http';
import {scrypt as scryptCallback,randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {readFile,stat,mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {resolve,join,extname,sep} from 'node:path';
import {openStore,AppError,check,id,now} from './lib/db.mjs';
import {saveMedia,discardMedia,IMAGE_LIMIT} from './lib/media.mjs';
import {createWorker} from './lib/worker.mjs';
import {modelCapabilities} from './lib/model-capabilities.mjs';
const scrypt=promisify(scryptCallback),hash=s=>createHash('sha256').update(s).digest('hex');
const integer=(value,fallback,min,max)=>{const n=Number(value??fallback);if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error('Invalid numeric configuration');return n;};
const dataDir=resolve(process.env.MUSE_DATA_DIR||'./data');
const config={port:integer(process.env.MUSE_API_PORT,8787,1,65535),baseUrl:(process.env.MUSE_NEW_API_BASE_URL||'').replace(/\/$/,''),apiKey:process.env.MUSE_NEW_API_KEY||'',imageModel:process.env.MUSE_IMAGE_MODEL||'',agentModel:process.env.MUSE_AGENT_MODEL||'',videoModel:process.env.MUSE_VIDEO_MODEL||'',mediaDir:join(dataDir,'assets'),timeout:integer(process.env.MUSE_UPSTREAM_TIMEOUT_MS,120000,100,600000),pollInterval:integer(process.env.MUSE_POLL_INTERVAL_MS,3000,10,30000),pollDeadline:integer(process.env.MUSE_POLL_DEADLINE_MS,1200000,100,3600000),concurrency:integer(process.env.MUSE_CONCURRENCY,2,1,4),storageLimit:integer(process.env.MUSE_STORAGE_LIMIT,1073741824,1000000,100000000000)};
const prices={image:integer(process.env.MUSE_IMAGE_CREDITS,12,1,1000000),agent:integer(process.env.MUSE_AGENT_CREDITS,2,1,1000000),video:integer(process.env.MUSE_VIDEO_CREDITS,80,1,1000000)};
const registration=process.env.MUSE_REGISTRATION!=='false',signupCredits=integer(process.env.MUSE_SIGNUP_CREDITS,100,0,1000000);
const signupPerIP=integer(process.env.MUSE_SIGNUP_PER_IP_DAY,5,1,10000),signupPerDay=integer(process.env.MUSE_SIGNUP_PER_DAY,50,1,100000);
const secureCookie=process.env.MUSE_SECURE_COOKIES==='true';
const staticRoot=resolve(process.env.MUSE_STATIC_ROOT||'./dist');
const store=openStore(dataDir);await mkdir(config.mediaDir,{recursive:true,mode:0o700});
async function passwordHash(password){const salt=randomBytes(16).toString('hex');return `${salt}:${(await scrypt(password,salt,64)).toString('hex')}`;}
async function verifyPassword(password,encoded){const [salt,want]=encoded.split(':');const got=await scrypt(password,salt,64);const expected=Buffer.from(want,'hex');return got.length===expected.length&&timingSafeEqual(got,expected);}
const dummy=await passwordHash(randomBytes(32).toString('hex'));
if(!store.get('SELECT count(*) n FROM users').n){const initialPassword=process.env.MUSE_ADMIN_PASSWORD||process.env.MUSE_ACCESS_PASSWORD;check(initialPassword?.length>=10,500,'首次启动需配置至少 10 位 MUSE_ADMIN_PASSWORD');store.createUser(process.env.MUSE_ADMIN_USER||process.env.MUSE_ACCESS_USER||'muse',await passwordHash(initialPassword),'admin',integer(process.env.MUSE_INITIAL_CREDITS,2500,0,1000000));}
const worker=createWorker(store,config);worker.recover();
const json=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(body));};
async function body(req){check(String(req.headers['content-type']).startsWith('application/json'),415,'请发送 JSON 请求');let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;check(length<=29*1024*1024,413,'请求过大');chunks.push(chunk);}try{const x=JSON.parse(Buffer.concat(chunks).toString()||'{}');check(x&&typeof x==='object'&&!Array.isArray(x),400,'无效请求');return x;}catch(e){if(e instanceof AppError)throw e;throw new AppError(400,'JSON 格式错误');}}
const string=(v,label,max=4000,min=1)=>{check(typeof v==='string'&&v.trim().length>=min&&v.length<=max,400,`${label}长度应为 ${min}–${max} 字符`);return v.trim();};
const keyOf=req=>{const key=req.headers['idempotency-key'];check(typeof key==='string'&&/^[a-zA-Z0-9-]{8,100}$/.test(key),400,'需要有效的幂等键');return key;};
function session(req){const token=req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('muse_session='))?.slice(13);if(!token)return null;const s=store.get('SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>?',hash(token),Date.now());if(!s)return null;const u=store.user(s.user_id);return u&&!u.disabled?u:null;}
function cookie(res,token,maxAge=604800){res.setHeader('set-cookie',`muse_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureCookie?'; Secure':''}`);}
const loginAttempts=new Map();
function rateLogin(req){const addr=req.socket.remoteAddress;const t=Date.now();for(const [k,v] of loginAttempts)if(v.expires<t)loginAttempts.delete(k);check(loginAttempts.size<5000||loginAttempts.has(addr),429,'请求过多');const v=loginAttempts.get(addr)||{count:0,expires:t+600000};check(++v.count<=30,429,'登录尝试过多，请 10 分钟后重试');loginAttempts.set(addr,v);}
function safeAsset(a){const {path,user_id,sha256,...rest}=a;return {...rest,url:`/api/assets/${a.id}/file`,downloadUrl:`/api/assets/${a.id}/file?download=1`};}
function safeJob(j){const {user_id,idempotency_key,request_hash,result,...rest}=j;let out=result?JSON.parse(result):null;if(out?._pendingMedia)out=null;return {...rest,params:JSON.parse(j.params),result:out,assets:store.all('SELECT * FROM assets WHERE job_id=? AND deleted=0',j.id).map(safeAsset)};}
function snapshot(uid){return {user:store.user(uid),projects:store.all('SELECT * FROM projects WHERE user_id=? ORDER BY created_at DESC',uid),jobs:store.all('SELECT * FROM jobs WHERE user_id=? ORDER BY created_at DESC LIMIT 100',uid).map(safeJob),assets:store.all('SELECT * FROM assets WHERE user_id=? ORDER BY created_at DESC LIMIT 200',uid).map(safeAsset),ledger:store.all('SELECT * FROM ledger WHERE user_id=? ORDER BY rowid DESC LIMIT 100',uid),canvases:store.all('SELECT * FROM canvases WHERE user_id=? ORDER BY updated_at DESC',uid).map(c=>({...c,document:JSON.parse(c.document)}))};}
function jobInput(uid,b){
 const kind=b.kind||'image';check(['image','video','agent'].includes(kind),400,'不支持的任务类型');
 const model=kind==='video'?config.videoModel:kind==='agent'?config.agentModel:config.imageModel;
 check(config.baseUrl&&config.apiKey&&model,503,'该能力尚未配置');
 const p=store.owned('projects',uid,b.projectId);check(!p.archived,409,'项目已归档');
 const prompt=string(b.prompt,'提示词',kind==='video'?6000:4000),params={};
 if(kind==='image'){
  const cap=modelCapabilities(model,'image');check(cap,503,'该图片模型尚未配置尺寸能力');
  // Keep omitted legacy requests stable for idempotency; new clients send auto explicitly.
  params.size=b.size??'1024x1024';check(cap.sizes.some(s=>s.value===params.size),400,'当前图片模型不支持该尺寸');
  if(b.assetId){const a=store.owned('assets',uid,b.assetId);check(!a.deleted&&a.mime.startsWith('image/'),400,'参考图不可用');params.assetId=a.id;}
 }
 if(kind==='video'){
  const cap=modelCapabilities(model,'video');check(cap,503,'当前视频模型尚未配置能力');
  params.duration=b.duration===undefined||b.duration==='auto'?cap.defaults.duration:b.duration;
  params.ratio=b.ratio===undefined||b.ratio==='auto'?cap.defaults.ratio:b.ratio;
  check(Number.isInteger(params.duration)&&cap.durations.includes(params.duration),400,'当前视频模型支持 4–15 整数秒');
  check(cap.ratios.includes(params.ratio),400,'当前文生视频不支持该比例');
  // Missing resolution is the pre-existing 768P contract; do not alter legacy hashes.
  if(b.resolution!==undefined){params.resolution=b.resolution==='auto'?cap.defaults.resolution:b.resolution;check(cap.resolutions.includes(params.resolution),400,'当前视频模型不支持该清晰度');}
 }
 return {kind,model,prompt,params,projectId:p.id,cost:prices[kind]};
}
function enqueue(uid,inputs,key,expectedCost){const total=inputs.reduce((s,x)=>s+x.cost,0);check(Number.isInteger(expectedCost)&&expectedCost===total,409,'价格已变化，请刷新后确认任务预算');const jobs=store.enqueue(uid,inputs,key,hash(JSON.stringify(inputs)));worker.pump();return {jobs:jobs.map(j=>safeJob(store.get('SELECT * FROM jobs WHERE id=?',j.id))),cost:total};}
function validateCanvas(doc){
 check(doc&&Array.isArray(doc.nodes)&&Array.isArray(doc.edges)&&doc.nodes.length<=40&&doc.edges.length<=80,400,'画布最多 40 个节点和 80 条连线');const ids=new Set();
 const nodes=doc.nodes.map(n=>{check(typeof n.id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(n.id)&&!ids.has(n.id),400,'节点 ID 无效');ids.add(n.id);check(['prompt','image','asset','output'].includes(n.type),400,'节点类型无效');check(Number.isFinite(n.x)&&Number.isFinite(n.y),400,'节点坐标无效');if(n.type==='image'&&n.size!==undefined)check(modelCapabilities(config.imageModel,'image')?.sizes.some(s=>s.value===n.size),400,'画布图片尺寸不支持');return {id:n.id,type:n.type,...(n.type==='image'&&n.size!==undefined?{size:n.size}:{}),x:Math.max(0,Math.min(3000,n.x)),y:Math.max(0,Math.min(2000,n.y)),text:String(n.text||'').slice(0,4000),assetId:String(n.assetId||'').slice(0,100)};});
 const edgeSet=new Set();const edges=doc.edges.map(e=>{check(ids.has(e.from)&&ids.has(e.to)&&e.from!==e.to,400,'连线无效');const key=e.from+'>'+e.to;check(!edgeSet.has(key),400,'不能重复连线');edgeSet.add(key);return {from:e.from,to:e.to};});
 const visited=new Set(),visiting=new Set();function visit(n){check(!visiting.has(n),400,'画布不能包含循环');if(visited.has(n))return;visiting.add(n);for(const e of edges.filter(e=>e.from===n))visit(e.to);visiting.delete(n);visited.add(n);}for(const n of ids)visit(n);
 return {nodes,edges};
}
const server=http.createServer(async(req,res)=>{
 res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','same-origin');res.setHeader('x-frame-options','DENY');
 try{
  const url=new URL(req.url,'http://localhost'),path=url.pathname,method=req.method;
  if(method==='GET'&&path==='/healthz')return json(res,200,{status:'ok',schema:2});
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
   if(path==='/api/config'&&method==='GET')return json(res,200,{provider:'new-api',configured:Boolean(config.baseUrl&&config.apiKey&&config.imageModel),imageModel:config.imageModel,agentModel:config.agentModel,videoModel:config.videoModel,capabilities:{image:modelCapabilities(config.imageModel,'image'),video:modelCapabilities(config.videoModel,'video')},prices,billingMode:'test',storageLimit:config.storageLimit,version:'0.2.0',registration,signupCredits});
   if(path==='/api/state'&&method==='GET')return json(res,200,snapshot(uid));
   if(path==='/api/projects'&&method==='POST'){const b=await body(req);check(store.get('SELECT count(*) n FROM projects WHERE user_id=?',uid).n<100,400,'最多 100 个项目');const pid=id();store.run('INSERT INTO projects VALUES(?,?,?,?,?)',pid,uid,string(b.name,'项目名称',80),0,now());return json(res,201,store.owned('projects',uid,pid));}
   let match=path.match(/^\/api\/projects\/([^/]+)$/);
   if(match&&method==='PATCH'){store.owned('projects',uid,match[1]);const b=await body(req);if(b.name!==undefined)store.run('UPDATE projects SET name=? WHERE id=?',string(b.name,'项目名称',80),match[1]);if(b.archived!==undefined)store.run('UPDATE projects SET archived=? WHERE id=?',b.archived?1:0,match[1]);return json(res,200,store.owned('projects',uid,match[1]));}
   if((path==='/api/jobs'||path==='/api/generations')&&method==='POST'){const b=await body(req);return json(res,202,enqueue(uid,[jobInput(uid,b)],keyOf(req),b.expectedCost));}
   if(path==='/api/jobs/batch'&&method==='POST'){const b=await body(req);check(Array.isArray(b.items)&&b.items.length>=1&&b.items.length<=4,400,'每批 1–4 张');return json(res,202,enqueue(uid,b.items.map(x=>jobInput(uid,{...x,kind:'image',projectId:b.projectId})),keyOf(req),b.expectedCost));}
   if(path==='/api/jobs'&&method==='GET'){const offset=Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0));return json(res,200,store.all('SELECT * FROM jobs WHERE user_id=? ORDER BY created_at DESC LIMIT 100 OFFSET ?',uid,offset).map(safeJob));}
   match=path.match(/^\/api\/(?:jobs|generations)\/([^/]+)(?:\/(cancel|resume|execute))?$/);
   if(match){const j=store.owned('jobs',uid,match[1]);
    if(method==='GET'&&!match[2])return json(res,200,safeJob(j));
    if(method==='POST'&&match[2]==='cancel'){check(j.status==='queued',409,'只有尚未提交的任务可以取消');return json(res,200,safeJob(store.settle(j.id,'cancelled','用户取消排队任务')));}
    if(method==='POST'&&match[2]==='resume'){worker.resume(j.id);return json(res,200,{ok:true});}
    if(method==='POST'&&match[2]==='execute'){const b=await body(req),result=j.result?JSON.parse(j.result):null;check(j.kind==='agent'&&j.status==='succeeded'&&result?.plan?.length,409,'该任务没有可执行的图片计划');return json(res,202,enqueue(uid,result.plan.map(p=>jobInput(uid,{kind:'image',projectId:j.project_id,prompt:p.prompt})),`plan-${j.id}`,b.expectedCost));}
   }
   if(path==='/api/assets'&&method==='GET'){const offset=Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0));return json(res,200,store.all('SELECT * FROM assets WHERE user_id=? ORDER BY created_at DESC LIMIT 100 OFFSET ?',uid,offset).map(safeAsset));}
   if(path==='/api/assets'&&method==='POST'){
    const b=await body(req),p=store.owned('projects',uid,b.projectId);check(!p.archived,409,'项目已归档');check(typeof b.data==='string'&&b.data.length<=IMAGE_LIMIT*1.4&&/^[A-Za-z0-9+/]+={0,2}$/.test(b.data),400,'上传格式不合法');const name=string(b.name,'文件名',100);const file=await saveMedia(config.mediaDir,Buffer.from(b.data,'base64'),name);
    try{store.tx(()=>{const used=store.get('SELECT COALESCE(sum(bytes),0) n FROM assets WHERE user_id=?',uid).n;check(used+file.bytes<=config.storageLimit,413,'资产空间不足');store.run('INSERT INTO assets(id,user_id,project_id,name,mime,bytes,sha256,path,created_at) VALUES(?,?,?,?,?,?,?,?,?)',file.id,uid,p.id,file.name,file.mime,file.bytes,file.sha256,file.path,now());});}catch(e){await discardMedia(config.mediaDir,[file]);throw e;}
    return json(res,201,safeAsset(store.owned('assets',uid,file.id)));
   }
   match=path.match(/^\/api\/assets\/([^/]+)(?:\/(file))?$/);
   if(match){const a=store.owned('assets',uid,match[1]);
    if(method==='PATCH'&&!match[2]){const b=await body(req);if(b.name!==undefined)store.run('UPDATE assets SET name=? WHERE id=?',string(b.name,'资产名称',100),a.id);if(b.deleted!==undefined)store.run('UPDATE assets SET deleted=? WHERE id=?',b.deleted?1:0,a.id);return json(res,200,safeAsset(store.owned('assets',uid,a.id)));}
    if(['GET','HEAD'].includes(method)&&match[2]){
     check(!a.deleted,404,'资产已移入回收站');const filename=join(config.mediaDir,a.path),info=await stat(filename);let start=0,end=info.size-1,status=200;
     if(req.headers.range){const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);check(range,416,'无效范围');start=Number(range[1]);end=range[2]?Math.min(Number(range[2]),end):end;check(start<=end&&start<info.size,416,'无效范围');status=206;res.setHeader('content-range',`bytes ${start}-${end}/${info.size}`);}
     res.writeHead(status,{'content-type':a.mime,'content-length':end-start+1,'accept-ranges':'bytes','cache-control':'private, no-store','content-disposition':`${url.searchParams.has('download')?'attachment':'inline'}; filename="${a.id}${extname(a.path)}"`});if(method==='HEAD')return res.end();createReadStream(filename,{start,end}).on('error',()=>res.destroy()).pipe(res);return;
    }
   }
   if(path==='/api/ledger'&&method==='GET'){const offset=Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0));return json(res,200,store.all('SELECT * FROM ledger WHERE user_id=? ORDER BY rowid DESC LIMIT 100 OFFSET ?',uid,offset));}
   if(path==='/api/canvases'&&method==='POST'){const b=await body(req);store.owned('projects',uid,b.projectId);check(store.get('SELECT count(*) n FROM canvases WHERE user_id=?',uid).n<100,400,'最多 100 张画布');const cid=id(),doc=validateCanvas(b.document||{nodes:[],edges:[]});store.run('INSERT INTO canvases VALUES(?,?,?,?,?,?,?)',cid,uid,b.projectId,string(b.name,'画布名称',80),JSON.stringify(doc),1,now());return json(res,201,{...store.owned('canvases',uid,cid),document:doc});}
   match=path.match(/^\/api\/canvases\/([^/]+)(?:\/(run))?$/);
   if(match){const c=store.owned('canvases',uid,match[1]);
    if(method==='PATCH'){const b=await body(req),doc=validateCanvas(b.document);check(b.version===c.version,409,'画布已在另一窗口修改，请刷新');const saved=store.run('UPDATE canvases SET document=?,version=version+1,updated_at=? WHERE id=? AND version=?',JSON.stringify(doc),now(),c.id,b.version);check(saved.changes===1,409,'画布已在另一窗口修改，请刷新');return json(res,200,{...store.owned('canvases',uid,c.id),document:doc});}
    if(method==='POST'&&match[2]==='run'){
     const b=await body(req),current=store.owned('canvases',uid,c.id),doc=validateCanvas(JSON.parse(current.document));check(b.version===current.version,409,'请先保存当前画布');const images=doc.nodes.filter(n=>n.type==='image');check(images.length>0&&images.length<=4,400,'运行需要 1–4 个图片节点');
     const inputs=images.map(n=>{const parents=doc.edges.filter(e=>e.to===n.id).map(e=>doc.nodes.find(x=>x.id===e.from));check(parents.every(p=>['prompt','asset'].includes(p.type)),400,'图片节点仅支持提示词和参考图输入');const prompts=parents.filter(p=>p.type==='prompt');const assets=parents.filter(p=>p.type==='asset');check(prompts.length>0&&assets.length<=1,400,'图片节点需连接提示词，最多一张参考图');const input=jobInput(uid,{kind:'image',projectId:c.project_id,prompt:prompts.map(p=>p.text).join('\n'),size:n.size,assetId:assets[0]?.assetId});input.params.canvasId=c.id;input.params.nodeId=n.id;return input;});
     return json(res,202,enqueue(uid,inputs,keyOf(req),b.expectedCost));
    }
   }
   if(path.startsWith('/api/admin/')){
    check(user.role==='admin',403,'需要管理员权限');
    if(path==='/api/admin/users'&&method==='GET')return json(res,200,store.all('SELECT id,username,role,disabled,credits,held,created_at FROM users ORDER BY created_at'));
    if(path==='/api/admin/users'&&method==='POST'){const b=await body(req),username=string(b.username,'账号',32,2);check(/^[a-zA-Z0-9_-]+$/.test(username),400,'账号只允许字母、数字、下划线和横线');check(!store.get('SELECT id FROM users WHERE username=?',username),409,'账号已存在');const amount=Number(b.credits||0);check(Number.isSafeInteger(amount)&&amount>=0&&amount<=1000000,400,'额度无效');return json(res,201,store.createUser(username,await passwordHash(string(b.password,'密码',128,10)),'member',amount));}
    match=path.match(/^\/api\/admin\/users\/([^/]+)(?:\/(credits))?$/);
    if(match){const target=store.user(match[1]);check(target,404,'用户不存在');const b=await body(req);
     if(method==='POST'&&match[2]==='credits'){const amount=Number(b.amount);check(Number.isSafeInteger(amount)&&amount>0&&amount<=1000000,400,'额度必须为 1–1000000 的整数');return json(res,200,store.grant(target.id,amount,keyOf(req),uid,string(b.note,'发放说明',200)));}
     if(method==='PATCH'&&!match[2]){check(target.id!==uid&&target.role!=='admin',403,'不能在此停用管理员');check(typeof b.disabled==='boolean',400,'缺少账号状态');store.tx(()=>{store.run('UPDATE users SET disabled=? WHERE id=?',b.disabled?1:0,target.id);store.run('DELETE FROM sessions WHERE user_id=?',target.id);});return json(res,200,store.user(target.id));}
    }
    if(path==='/api/admin/uncertain'&&method==='GET')return json(res,200,store.all("SELECT * FROM jobs WHERE status='uncertain' ORDER BY created_at LIMIT 100").map(safeJob));
    match=path.match(/^\/api\/admin\/jobs\/([^/]+)\/release$/);
    if(match&&method==='POST'){const b=await body(req),j=store.get('SELECT * FROM jobs WHERE id=?',match[1]);check(j?.status==='uncertain',409,'任务不在待核对状态');const note=string(b.note,'核对说明',300,5);store.settle(j.id,'failed',`管理员核对后释放测试额度：${note}`);return json(res,200,{ok:true});}
   }
   throw new AppError(404,'接口不存在');
  }
  check(method==='GET'||method==='HEAD',405,'不支持的方法');
  let requested;try{requested=decodeURIComponent(path);}catch{throw new AppError(400,'路径错误');}
  const file=resolve(staticRoot,'.'+requested);check(file===staticRoot||file.startsWith(staticRoot+sep),403,'禁止访问');
  let target=file;try{if(!(await stat(target)).isFile())target=join(staticRoot,'index.html');}catch{check(!extname(path),404,'文件不存在');target=join(staticRoot,'index.html');}
  const bytes=await readFile(target),type={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'}[extname(target)]||'application/octet-stream';
  res.writeHead(200,{'content-type':type,'cache-control':extname(target)==='.html'?'no-cache':'public, max-age=86400'});res.end(method==='HEAD'?undefined:bytes);
 }catch(e){if(res.headersSent)return res.destroy();const status=e.status||500;console.error(JSON.stringify({event:'http_error',status,message:status===500?e.message:undefined}));json(res,status,{error:{message:status===500?'服务暂时不可用':e.message}});}
});
server.requestTimeout=60000;
server.listen(config.port,process.env.MUSE_BIND||'0.0.0.0',()=>console.log(`MUSE 0.2 listening on ${config.port}; schema 2; persistent data ${dataDir}`));
process.on('SIGTERM',()=>{worker.stop();server.close();setTimeout(()=>process.exit(0),1000).unref();});
