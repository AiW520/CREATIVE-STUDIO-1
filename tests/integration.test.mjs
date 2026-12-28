import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {directorMessages} from '../lib/studio-worker.mjs';
import {openStore} from '../lib/db.mjs';
import {publicIP,download} from '../lib/media.mjs';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('persistent accounts, jobs, ledger and isolated assets',async t=>{
 const streamGate=Promise.withResolvers();
 const dir=await mkdtemp(join(tmpdir(),'muse-integration-'));let child,logs='',posts=0,videoPolls=0,editCalls=0;const captured=[];const mock=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;let data;try{data=JSON.parse(raw)}catch{}res.setHeader('content-type','application/json');
  if(req.method==='POST'){posts++;captured.push({path:req.url,data,raw});}
  if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'gpt-4o-mini',object:'model',owned_by:'openai'},{id:'gpt-image-1',object:'model',owned_by:'openai'},{id:'gpt-image-2',object:'model',owned_by:'openai'},{id:'MiniMax-H3'},{id:'mock-video'},{id:'alt-chat'},{id:'invalid model'}]}));
  if(req.url==='/v1/images/edits'){editCalls++;assert.match(req.headers['content-type'],/^multipart\/form-data; boundary=/);assert.match(raw,/name="image"; filename=/);return res.end(JSON.stringify({data:[{b64_json:png}]}));}
  if(req.url==='/v1/chat/completions'&&data?.stream){
   const chunk=content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n';
   res.writeHead(200,{'content-type':'text/event-stream'});
   res.write(chunk('{"operations":[{"tool":"create_node","node":{"id":"sky","type":"prompt","x":40,"y":40,"text":"星辰"}}'));
   await streamGate.promise;
   return res.end(chunk('],"summary":"完成"}')+'data: [DONE]\n\n');
  }
  if(req.url==='/v1/chat/completions')return res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({summary:'Plan',images:[{title:'first',prompt:'from-agent'}]})}}]}));
  if(req.url==='/v2/video_generation'){assert.equal(data.model,'MiniMax-H3');assert.equal(data.content[0].type,'text');return res.end(JSON.stringify({task_id:'video-test'}));}
  if(req.url.startsWith('/v2/query/video_generation/')){videoPolls++;return res.end(JSON.stringify({task:{status:'failed',error:{message:'video rejected'}}}));}
  if(req.method==='GET')return res.end(JSON.stringify({status:'succeeded',data:[{b64_json:png}]}));
  if(data?.prompt==='failover'){res.statusCode=429;return res.end(JSON.stringify({error:{message:'primary rate limited'}}));}
  if(data?.prompt==='taskid-402'||data?.prompt==='taskid-429'){res.statusCode=data.prompt.endsWith('402')?402:429;return res.end(JSON.stringify({task_id:'provider-task',error:{message:'request state unavailable'}}));}
  if(data?.prompt==='known-fail'){res.statusCode=400;return res.end(JSON.stringify({error:{message:'invalid prompt'}}));}
  if(data?.prompt==='uncertain'){res.statusCode=502;return res.end(JSON.stringify({error:{message:'provider unavailable'}}));}
  if(data?.prompt==='delayed')await sleep(700);
  if(data?.prompt==='async')return res.end(JSON.stringify({request_id:'mock-async'}));
  res.end(JSON.stringify({data:[{b64_json:png}]}));
 });mock.listen(0,'127.0.0.1');await once(mock,'listening');const upstream=mock.address().port;
 const portServer=http.createServer();portServer.listen(0,'127.0.0.1');await once(portServer,'listening');const port=portServer.address().port;await new Promise(r=>portServer.close(r));const base='http://127.0.0.1:'+port;
 async function start(imageModel='gpt-image-1',extra={}){child=spawn(process.execPath,['server.mjs'],{env:{...process.env,MUSE_DATA_DIR:dir,MUSE_API_PORT:String(port),MUSE_BIND:'127.0.0.1',MUSE_ADMIN_USER:'admin',MUSE_ADMIN_PASSWORD:'test-admin-password',MUSE_INITIAL_CREDITS:'1000',MUSE_SIGNUP_CREDITS:'100',MUSE_SIGNUP_PER_IP_DAY:'20',MUSE_NEW_API_BASE_URL:'http://127.0.0.1:'+upstream,MUSE_NEW_API_KEY:'fake-test-key',MUSE_GATEWAY_ADMIN_URL:'https://gateway.example.com/console/channel',MUSE_IMAGE_MODEL:imageModel,MUSE_AGENT_MODEL:'gpt-4o-mini',MUSE_VIDEO_MODEL:'MiniMax-H3',MUSE_POLL_INTERVAL_MS:'10',MUSE_POLL_DEADLINE_MS:'3000',MUSE_UPSTREAM_TIMEOUT_MS:'1000',...extra}});child.stderr.on('data',b=>logs+=b);child.stdout.on('data',b=>logs+=b);for(let i=0;i<100;i++){try{if((await fetch(base+'/healthz')).ok)return;}catch{}if(child.exitCode!==null)throw new Error(logs);await sleep(30);}throw new Error('startup timeout '+logs);}
 async function stop(signal='SIGTERM'){if(!child||child.exitCode!==null)return;child.kill(signal);await once(child,'exit');}
 async function request(path,{body,cookie,method=body===undefined?'GET':'POST',key,security=true}={}){const r=await fetch(base+'/api'+path,{method,headers:{'content-type':'application/json',...(security?{'X-Muse-Request':'1'}:{}),...(cookie?{cookie}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});const data=r.headers.get('content-type')?.includes('json')?await r.json():Buffer.from(await r.arrayBuffer());return {status:r.status,data,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
 const register=async username=>{const r=await request('/auth/register',{body:{username,password:'password-for-tests'}});assert.equal(r.status,201,JSON.stringify(r.data));return r.cookie;};
 const state=async cookie=>(await request('/state',{cookie})).data;
 async function terminal(cookie,jid){for(let i=0;i<150;i++){const {data}=await request('/jobs/'+jid,{cookie});if(!['running','queued'].includes(data.status))return data;await sleep(30);}throw new Error('task timeout');}
 let alice,bob,admin,pid,bpid,asset,jid;
 try{await start();
 await t.test('registration grants exactly once, session auth, CSRF and isolation',async()=>{assert.equal((await request('/state')).status,401);assert.equal((await request('/auth/register',{body:{username:'blocked',password:'password-for-tests'},security:false})).status,403);alice=await register('alice');bob=await register('bob');const s=await state(alice);assert.equal(s.user.credits,100);assert.equal(s.ledger.length,1);assert.equal(s.ledger[0].amount,100);pid=s.projects[0].id;bpid=(await state(bob)).projects[0].id;assert.equal((await request('/auth/register',{body:{username:'alice',password:'password-for-tests'}})).status,409);assert.equal((await request('/projects/'+pid,{cookie:bob,method:'PATCH',body:{name:'hijack'}})).status,404);admin=(await request('/auth/login',{body:{username:'admin',password:'test-admin-password'}})).cookie;assert.ok(admin);assert.equal((await request('/admin/users',{cookie:alice})).status,403);});
 await t.test('gateway admin link is available only to administrators',async()=>{
  assert.equal((await request('/config',{cookie:admin})).data.gatewayAdminUrl,'https://gateway.example.com/console/channel');
  assert.equal(Object.hasOwn((await request('/config',{cookie:alice})).data,'gatewayAdminUrl'),false);
  assert.equal((await request('/config')).status,401);
 });
 await t.test('admin model center syncs the gateway, gates model capabilities and protects writes',async()=>{
  assert.equal((await request('/admin/models',{cookie:alice})).status,403);
  const synced=await request('/admin/models/sync',{cookie:admin,body:{}});
  assert.equal(synced.status,200,JSON.stringify(synced.data));assert.equal(synced.data.synced,6);
  assert.equal(synced.data.catalog.models.find(m=>m.id==='gpt-image-1').capability,true);
  assert.equal(synced.data.catalog.models.find(m=>m.id==='mock-video').capability,false);
  assert.equal(Object.hasOwn(synced.data.catalog.models[0],'apiKey'),false);
  assert.equal((await request('/admin/models/defaults',{cookie:admin,method:'PATCH',body:{agent:'gpt-4o-mini',image:'mock-video'}})).status,400);
  assert.equal((await request('/admin/models/defaults',{cookie:admin,method:'PATCH',body:{agent:'gpt-4o-mini',image:'gpt-image-1'}})).status,200);
  assert.equal((await request('/admin/models/test',{cookie:admin,body:{model:'gpt-4o-mini'}})).data.ok,true);
  assert.equal((await request('/admin/models/test',{cookie:admin,body:{model:'missing'}})).status,404);
  const channelList=await request('/admin/channels',{cookie:admin});
  assert.equal(channelList.status,200,JSON.stringify(channelList.data));
  assert.ok(channelList.data.channels.length>0);
  assert.equal(channelList.data.metrics.target,95);
  assert.equal((await request('/admin/channels',{cookie:alice})).status,403);
  assert.equal((await request('/admin/metrics',{cookie:alice})).status,403);
  const channel=channelList.data.channels[0];
  assert.equal((await request('/admin/channels/'+channel.id,{cookie:admin,method:'PATCH',body:{priority:channel.priority+1}})).status,200);
  const originalModels=channel.models;
  assert.equal((await request('/admin/channels/'+channel.id,{cookie:admin,method:'PATCH',body:{models:['gpt-image-1']}})).status,200);
  assert.equal((await request('/admin/models/sync',{cookie:admin,body:{}})).status,200);
  assert.deepEqual((await request('/admin/channels',{cookie:admin})).data.channels.find(item=>item.id===channel.id).models,['gpt-image-1']);
  assert.equal((await request('/admin/channels/'+channel.id,{cookie:admin,method:'PATCH',body:{models:originalModels}})).status,200);
  assert.equal((await request('/admin/suppliers/'+channel.supplier,{cookie:admin,method:'PATCH',body:{enabled:false}})).status,200);
  assert.equal((await request('/admin/suppliers/'+channel.supplier,{cookie:admin,method:'PATCH',body:{enabled:true}})).status,200);
 });
 await t.test('director routes to chosen chat model, canvas checks the pinned image model',async()=>{
  const projectId=(await state(admin)).projects[0].id;
  const document={nodes:[{id:'i',type:'image',model:'gpt-image-2',size:'1536x864',x:1,y:1}],edges:[]};
  const canvas=await request('/canvases',{cookie:admin,body:{projectId,name:'Model selection',document}});
  assert.equal(canvas.status,201);
  const key=randomUUID(),direct=model=>request('/canvases/'+canvas.data.id+'/direct',{cookie:admin,key,body:{version:1,provider:'new-api',model,instruction:'describe',expectedCost:2}});
  const r=await direct('alt-chat');
  assert.equal(r.status,202);
  await terminal(admin,r.data.jobs[0].id);
  assert.equal(captured.at(-1).data.model,'alt-chat');
  assert.equal((await direct('gpt-4o-mini')).status,409);
  assert.equal((await request('/admin/models/alt-chat',{cookie:admin,method:'PATCH',body:{enabled:false}})).status,200);
  assert.ok(!(await request('/config',{cookie:alice})).data.models.agent.some(m=>m.id==='alt-chat'));
 });
 await t.test('operator role is limited to support work and cannot administer models or roles',async()=>{
  const memberCookie=await register('support-target'),memberId=(await state(memberCookie)).user.id;
  assert.equal((await request('/admin/users/'+memberId,{cookie:admin,method:'PATCH',body:{role:'operator'}})).status,200);
  const operator=(await request('/auth/login',{body:{username:'support-target',password:'password-for-tests'}})).cookie;
  assert.ok(operator);
  assert.equal((await request('/admin/users',{cookie:operator})).status,200);
  assert.equal((await request('/admin/uncertain',{cookie:operator})).status,200);
  assert.equal((await request('/admin/models',{cookie:operator})).status,403);
  assert.equal((await request('/admin/models/sync',{cookie:operator,body:{}})).status,403);
  assert.equal((await request('/admin/channels',{cookie:operator})).status,403);
  assert.equal((await request('/admin/metrics',{cookie:operator})).status,403);
  assert.equal((await request('/admin/channels/sync',{cookie:operator,body:{}})).status,403);
  const targetCookie=await register('support-member'),targetId=(await state(targetCookie)).user.id;
  assert.equal((await request('/admin/users/'+targetId,{cookie:operator,method:'PATCH',body:{role:'operator'}})).status,403);
  assert.equal((await request('/admin/users/'+targetId+'/credits',{cookie:operator,body:{amount:20,note:'support grant'},key:randomUUID()})).status,200);
  assert.equal((await request('/admin/users/'+memberId+'/credits',{cookie:operator,body:{amount:20,note:'own role grant'},key:randomUUID()})).status,403);
  assert.ok((await request('/admin/users',{cookie:operator})).data.every(u=>u.role==='member'));
  assert.equal((await request('/state',{cookie:memberCookie})).status,401);
  const uncertain=async cookie=>{
   const projectId=(await state(cookie)).projects[0].id;
   const r=await request('/jobs',{cookie,key:randomUUID(),body:{kind:'image',projectId,prompt:'uncertain',expectedCost:12}});
   const job=await terminal(cookie,r.data.jobs[0].id);
   assert.equal(job.status,'uncertain');
   return job.id;
  };
  const own=await uncertain(operator),other=await uncertain(targetCookie);
  const pending=(await request('/admin/uncertain',{cookie:operator})).data;
  assert.deepEqual(pending.map(j=>j.id),[other]);
  assert.ok(!('prompt' in pending[0])&&!('params' in pending[0]));
  const release=(cookie,id)=>request('/admin/jobs/'+id+'/release',{cookie,body:{note:'verified mock failure'}});
  assert.equal((await release(operator,own)).status,403);
  assert.equal((await release(admin,own)).status,200);
  assert.equal((await release(operator,other)).status,200);
  assert.equal((await state(targetCookie)).ledger.find(l=>l.kind==='release').actor_id,memberId);
  assert.equal((await request('/admin/users/'+targetId,{cookie:operator,method:'PATCH',body:{disabled:true}})).status,200);
 });
 await t.test('upload, private file, byte range, trash and restore',async()=>{const r=await request('/assets',{cookie:alice,body:{projectId:pid,name:'reference.png',data:png}});assert.equal(r.status,201,JSON.stringify(r.data));asset=r.data;assert.equal((await request('/assets/'+asset.id+'/file',{cookie:bob})).status,404);assert.equal((await request('/assets/'+asset.id+'/file',{cookie:alice})).data.length,Buffer.from(png,'base64').length);const range=await fetch(base+asset.url,{headers:{cookie:alice,range:'bytes=0-7'}});assert.equal(range.status,206);assert.equal((await range.arrayBuffer()).byteLength,8);await request('/assets/'+asset.id,{cookie:alice,method:'PATCH',body:{deleted:true}});assert.equal((await request('/assets/'+asset.id+'/file',{cookie:alice})).status,404);await request('/assets/'+asset.id,{cookie:alice,method:'PATCH',body:{deleted:false,name:'renamed.png'}});assert.equal((await request('/assets',{cookie:alice})).data[0].name,'renamed.png');});
 const submit=(prompt,extra={},key=randomUUID())=>request('/jobs',{cookie:alice,key,body:{projectId:pid,kind:'image',prompt,expectedCost:12,...extra}});
 await t.test('paid request idempotency and exact hold/capture ledger',async()=>{const key=randomUUID(),before=posts;const a=await submit('delayed',{},key);assert.equal(a.status,202);jid=a.data.jobs[0].id;const s=await state(alice);assert.equal(s.user.held,12);assert.equal(s.user.credits,100);const dup=await submit('delayed',{},key);assert.equal(dup.data.jobs[0].id,jid);assert.equal((await submit('changed',{},key)).status,409);assert.equal((await request('/jobs/'+jid,{cookie:bob})).status,404);assert.equal((await terminal(alice,jid)).status,'succeeded');assert.equal(posts-before,1);const after=await state(alice);assert.equal(after.user.credits,88);assert.equal(after.user.held,0);assert.equal(after.ledger.filter(l=>l.kind==='capture').length,1);});
 await t.test('known failures refund; unknown outcomes hold without automatic retry',async()=>{let r=await submit('known-fail');assert.equal((await terminal(alice,r.data.jobs[0].id)).status,'failed');assert.equal((await state(alice)).user.credits,88);r=await submit('uncertain');jid=r.data.jobs[0].id;assert.equal((await terminal(alice,jid)).status,'uncertain');assert.equal((await state(alice)).user.held,12);const before=posts;await stop();await start();assert.equal((await state(alice)).user.held,12);assert.equal(posts,before);assert.equal((await request('/jobs/'+jid+'/resume',{cookie:alice,body:{}})).status,409);assert.equal((await request('/admin/jobs/'+jid+'/release',{cookie:admin,body:{note:'checked upstream failure'}})).status,200);assert.equal((await state(alice)).user.held,0);});
 await t.test('image query, multipart edit and Agent execution use real adapters',async()=>{let r=await submit('async');assert.equal((await terminal(alice,r.data.jobs[0].id)).status,'succeeded');r=await submit('edit',{assetId:asset.id});assert.equal((await terminal(alice,r.data.jobs[0].id)).status,'succeeded');assert.equal(editCalls,1);r=await submit('plan',{kind:'agent',expectedCost:2});const j=await terminal(alice,r.data.jobs[0].id);assert.equal(j.result.plan.length,1);const execute=()=>request('/jobs/'+j.id+'/execute',{cookie:alice,body:{expectedCost:12}});const first=await execute(),second=await execute();assert.equal(first.data.jobs[0].id,second.data.jobs[0].id);await terminal(alice,first.data.jobs[0].id);});
 await t.test('history and snapshot show the same job media after trash and restore',async()=>{
  const history=async()=>(await request('/jobs?offset=0',{cookie:alice})).data;
  const rows=await history();
  const jobs=rows.filter(j=>j.assets.length);
  assert.ok(jobs.length>=2);
  assert.deepEqual((await state(alice)).jobs,rows);
  for(const job of jobs){
   assert.ok(job.assets.every(a=>a.job_id===job.id));
   assert.deepEqual((await request('/jobs/'+job.id,{cookie:alice})).data,job);
  }
  const [first,second]=jobs;
  const media=first.assets[0];
  for(const deleted of [true,false]){
   const change=await request('/assets/'+media.id,{cookie:alice,method:'PATCH',body:{deleted}});
   assert.equal(change.status,200);
   const page=await history();
   assert.deepEqual(page.find(j=>j.id===first.id).assets,deleted?[]:first.assets);
   assert.deepEqual(page.find(j=>j.id===second.id).assets,second.assets);
   assert.deepEqual((await state(alice)).jobs,page);
  }
 });
 await t.test('insufficient balance, grants idempotency, video failure refund',async()=>{assert.equal((await submit('video',{kind:'video',expectedCost:80})).status,402);const uid=(await state(alice)).user.id,key=randomUUID(),body={amount:100,note:'Testing grant'};assert.equal((await request(`/admin/users/${uid}/credits`,{cookie:admin,body,key})).status,200);const balance=(await state(alice)).user.credits;await request(`/admin/users/${uid}/credits`,{cookie:admin,body,key});assert.equal((await state(alice)).user.credits,balance);assert.equal((await request(`/admin/users/${uid}/credits`,{cookie:admin,body:{...body,amount:101},key})).status,409);const r=await submit('video',{kind:'video',expectedCost:80,duration:5,ratio:'16:9'});assert.equal((await terminal(alice,r.data.jobs[0].id)).status,'failed');assert.ok(videoPolls);assert.equal((await state(alice)).user.credits,balance);});
 await t.test('canvas version conflict, DAG validation and persisted execution',async()=>{const document={nodes:[{id:'p',type:'prompt',x:0,y:0,text:'canvas image'},{id:'i',type:'image',x:300,y:0}],edges:[{from:'p',to:'i'}]};let r=await request('/canvases',{cookie:alice,body:{name:'Test flow',projectId:pid,document}});assert.equal(r.status,201);const c=r.data;assert.equal((await request('/canvases/'+c.id,{cookie:bob,method:'PATCH',body:{document,version:1}})).status,404);assert.equal((await request('/canvases/'+c.id,{cookie:alice,method:'PATCH',body:{document,version:0}})).status,409);assert.equal((await request('/canvases/'+c.id,{cookie:alice,method:'PATCH',body:{document:{...document,edges:[...document.edges,{from:'i',to:'p'}]},version:1}})).status,400);r=await request('/canvases/'+c.id+'/run',{cookie:alice,body:{version:1,expectedCost:12},key:randomUUID()});assert.equal(r.status,202);assert.equal((await terminal(alice,r.data.jobs[0].id)).params.canvasId,c.id);await stop();await start();assert.equal((await state(alice)).canvases[0].id,c.id);assert.ok((await state(alice)).assets.length>=4);});
 await t.test('batch deduplication, costs and queued cancellation',async()=>{const key=randomUUID(),body={projectId:pid,items:[{prompt:'delayed'},{prompt:'delayed'},{prompt:'delayed'}],expectedCost:36};const first=await request('/jobs/batch',{cookie:alice,body,key});assert.equal(first.status,202);const second=await request('/jobs/batch',{cookie:alice,body,key});assert.deepEqual(first.data.jobs.map(j=>j.id).sort(),second.data.jobs.map(j=>j.id).sort());const waiting=first.data.jobs.find(j=>j.status==='queued');assert.ok(waiting);assert.equal((await request('/jobs/'+waiting.id+'/cancel',{cookie:alice,body:{}})).status,200);for(const j of first.data.jobs)await terminal(alice,j.id);});
 await t.test('simultaneous canvas saves reject stale versions',async()=>{
  const document={nodes:[],edges:[]};const {data:c}=await request('/canvases',{cookie:alice,body:{name:'Concurrent editing',projectId:pid,document}});
  const slow=http.request(base+'/api/canvases/'+c.id,{method:'PATCH',headers:{cookie:alice,'content-type':'application/json','X-Muse-Request':'1'}});
  const response=new Promise(resolve=>slow.on('response',r=>{r.resume();r.on('end',()=>resolve(r.statusCode));}));
  slow.write('{\"version\":1,');await sleep(60);
  const fast=await request('/canvases/'+c.id,{cookie:alice,method:'PATCH',body:{version:1,document:{nodes:[{id:'fast',type:'prompt',x:0,y:0,text:'saved first'}],edges:[]}}});
  slow.end('\"document\":'+JSON.stringify(document)+'}');
  assert.equal(fast.status,200);assert.equal(await response,409);
  assert.equal((await state(alice)).canvases.find(x=>x.id===c.id).document.nodes[0].id,'fast');
 });
 await t.test('canvas execution rejects a version changed while its body is arriving',async()=>{
  const document={nodes:[{id:'p',type:'prompt',x:0,y:0,text:'old prompt'},{id:'i',type:'image',x:300,y:0}],edges:[{from:'p',to:'i'}]};
  const {data:c}=await request('/canvases',{cookie:alice,body:{name:'Concurrent run',projectId:pid,document}});const before=posts;
  const slow=http.request(base+'/api/canvases/'+c.id+'/run',{method:'POST',headers:{cookie:alice,'content-type':'application/json','X-Muse-Request':'1','Idempotency-Key':randomUUID()}});
  const response=new Promise(resolve=>slow.on('response',r=>{r.resume();r.on('end',()=>resolve(r.statusCode));}));slow.write('{"version":1,');await sleep(60);
  assert.equal((await request('/canvases/'+c.id,{cookie:alice,method:'PATCH',body:{version:1,document:{...document,nodes:document.nodes.map(n=>n.type==='prompt'?{...n,text:'new prompt'}:n)}}})).status,200);
  slow.end('"expectedCost":12}');assert.equal(await response,409);assert.equal(posts,before);
 });
 await t.test('parallel canvas nodes settle success, failure and unknown independently',async()=>{
  const before=(await state(alice)).user.credits;
  const document={nodes:['success','known-fail','uncertain'].flatMap((text,i)=>[{id:'p'+i,type:'prompt',x:0,y:i*100,text},{id:'i'+i,type:'image',x:300,y:i*100}]),edges:[0,1,2].map(i=>({from:'p'+i,to:'i'+i}))};
  const {data:c}=await request('/canvases',{cookie:alice,body:{name:'Mixed results',projectId:pid,document}});
  const run=await request('/canvases/'+c.id+'/run',{cookie:alice,key:randomUUID(),body:{version:1,expectedCost:36}});assert.equal(run.status,202);
  const jobs=await Promise.all(run.data.jobs.map(j=>terminal(alice,j.id)));assert.deepEqual(jobs.map(j=>j.status).sort(),['failed','succeeded','uncertain']);
  const s=await state(alice);assert.equal(s.user.credits,before-12);assert.equal(s.user.held,12);
  for(const j of jobs){const entries=s.ledger.filter(l=>l.job_id===j.id);assert.equal(entries.filter(l=>l.kind==='hold').length,1);assert.equal(entries.filter(l=>l.kind==='capture').length,j.status==='succeeded'?1:0);assert.equal(entries.filter(l=>l.kind==='release').length,j.status==='failed'?1:0);}
  await request('/admin/jobs/'+jobs.find(j=>j.status==='uncertain').id+'/release',{cookie:admin,body:{note:'isolated upstream failure confirmed'}});
 });
 await t.test('simultaneous repeated submissions create one charge',async()=>{
  const key=randomUUID(),before=posts,balance=(await state(alice)).user.credits;
  const replies=await Promise.all(Array.from({length:8},()=>submit('delayed',{},key)));assert.ok(replies.every(r=>r.status===202));assert.equal(new Set(replies.map(r=>r.data.jobs[0].id)).size,1);
  await terminal(alice,replies[0].data.jobs[0].id);assert.equal(posts-before,1);assert.equal((await state(alice)).user.credits,balance-12);
 });
 await t.test('crash during paid request keeps hold without submitting again',async()=>{const r=await submit('delayed');const id=r.data.jobs[0].id;for(let i=0;i<20;i++){if((await request('/jobs/'+id,{cookie:alice})).data.status==='running')break;await sleep(10);}await sleep(40);const before=posts;await stop('SIGKILL');await start();const j=(await request('/jobs/'+id,{cookie:alice})).data;assert.equal(j.status,'uncertain');assert.equal(posts,before);assert.equal((await state(alice)).user.held,12);await request('/admin/jobs/'+id+'/release',{cookie:admin,body:{note:'interrupted test reconciled'}});});
 await t.test('model options reach JSON and multipart upstreams; invalid requests do not hold credits',async()=>{
  const config=(await request('/config',{cookie:admin})).data;
  assert.deepEqual(config.capabilities.image.sizes.map(s=>s.value),['auto','1024x1024','1024x1536','1536x1024']);
  const apid=(await state(admin)).projects[0].id;
  const create=(extra)=>request('/jobs',{cookie:admin,key:randomUUID(),body:{projectId:apid,kind:'image',prompt:'capability contract',expectedCost:12,...extra}});
  for(const size of ['auto','1024x1024','1024x1536','1536x1024']){
   const r=await create({size});assert.equal(r.status,202);assert.equal((await terminal(admin,r.data.jobs[0].id)).status,'succeeded');
   assert.equal(captured.at(-1).data.size,size);
  }
  const uploaded=(await request('/assets',{cookie:admin,body:{projectId:apid,name:'auto-edit.png',data:png}})).data;
  let r=await create({size:'auto',assetId:uploaded.id});await terminal(admin,r.data.jobs[0].id);
  assert.match(captured.at(-1).raw,/name="size"\r\n\r\nauto\r\n/);
  const video=extra=>create({kind:'video',expectedCost:80,...extra});
  r=await video({duration:'auto',ratio:'auto',resolution:'auto'});await terminal(admin,r.data.jobs[0].id);
  assert.deepEqual(Object.fromEntries(['duration','ratio','resolution'].map(k=>[k,captured.at(-1).data[k]])),{duration:5,ratio:'16:9',resolution:'768P'});
  for(let duration=4;duration<=15;duration++){
   const ratio=['16:9','9:16','1:1','4:3','3:4','21:9'][(duration-4)%6],resolution=duration%2?'2K':'768P';
   r=await video({duration,ratio,resolution});assert.equal(r.status,202);await terminal(admin,r.data.jobs[0].id);
   const wire=captured.at(-1).data;assert.equal(wire.duration,duration);assert.equal(wire.ratio,ratio);assert.equal(wire.resolution,resolution);
  }
  r=await video({duration:5,ratio:'16:9'});await terminal(admin,r.data.jobs[0].id);
  assert.equal(captured.at(-1).data.resolution,'768P');assert.equal(Object.hasOwn(r.data.jobs[0].params,'resolution'),false);
  const before=await state(admin),calls=posts;
  for(const invalid of [{size:'512x512'},{size:'256x256'},{size:'1920x1080'},{size:''}])assert.equal((await create(invalid)).status,400);
  for(const invalid of [{duration:0},{duration:3},{duration:16},{duration:4.5},{duration:null},{ratio:'adaptive'},{ratio:'2:1'},{resolution:'1080P'},{resolution:''}])assert.equal((await video(invalid)).status,400);
  const after=await state(admin);assert.equal(posts,calls);assert.equal(after.user.held,before.user.held);assert.equal(after.ledger.length,before.ledger.length);
  const document={nodes:[{id:'p',type:'prompt',x:0,y:0,text:'auto canvas'},{id:'i',type:'image',x:300,y:0,size:'auto'}],edges:[{from:'p',to:'i'}]};
  const c=(await request('/canvases',{cookie:admin,body:{projectId:apid,name:'Model options',document}})).data;
  assert.equal(c.document.nodes[1].size,'auto');
  r=await request('/canvases/'+c.id+'/run',{cookie:admin,key:randomUUID(),body:{version:1,expectedCost:12}});await terminal(admin,r.data.jobs[0].id);assert.equal(captured.at(-1).data.size,'auto');
  await stop();await start();const persisted=(await request('/jobs/'+r.data.jobs[0].id,{cookie:admin})).data;assert.equal(persisted.params.size,'auto');
 });
 await t.test('GPT Image 2 presets match director, generations, edits and canvas jobs',async()=>{
  await stop();await start('gpt-image-2');
  assert.equal((await request('/admin/models/sync',{cookie:admin,body:{}})).status,200);
  assert.equal((await request('/admin/models/defaults',{cookie:admin,method:'PATCH',body:{image:'gpt-image-2'}})).status,200);
  const {capabilities}= (await request('/config',{cookie:admin})).data;
  const sizes=capabilities.image.sizes;
  assert.deepEqual(sizes.map(s=>s.label),['自动','1:1','16:9','9:16','3:2','2:3','4:3','3:4','5:4','4:5','21:9','9:21']);
  const projectId=(await state(admin)).projects[0].id;
  const submitImage=extra=>request('/jobs',{cookie:admin,key:randomUUID(),body:{kind:'image',projectId,prompt:'landscape',expectedCost:12,...extra}});
  const system=directorMessages({prompt:'portrait'},{},'gpt-image-2')[0].content;
  assert.ok(!directorMessages({prompt:'portrait'},{},'gpt-image-1')[0].content.includes('864x1536'));
  for(const {label,value} of sizes){
   assert.ok(system.includes(label+'='+value));
   if(value!=='auto'){
    const [w,h]=value.split('x').map(Number),[x,y]=label.split(':').map(Number);
    assert.equal(w*y,h*x);assert.ok(!(w%16||h%16)&&w*h>=655360&&w*h<=8294400&&Math.max(w,h)<3840);
   }
   const r=await submitImage({size:value});
   assert.equal(r.status,202);
   const job=await terminal(admin,r.data.jobs[0].id);
   assert.equal(job.status,'succeeded');assert.equal(job.params.size,value);
   assert.equal(captured.at(-1).data.size,value);
  }
  const uploaded=(await request('/assets',{cookie:admin,body:{projectId,name:'edit.png',data:png}})).data;
  const edit=await submitImage({assetId:uploaded.id,size:'864x1536'});
  assert.equal((await terminal(admin,edit.data.jobs[0].id)).status,'succeeded');
  assert.match(captured.at(-1).raw,/name="size"\r\n\r\n864x1536\r\n/);
  const document={nodes:[{id:'p',type:'prompt',x:0,y:0,text:'panorama'},{id:'i',type:'image',x:300,y:0,size:'1792x768'}],edges:[{from:'p',to:'i'}]};
  const canvas=await request('/canvases',{cookie:admin,body:{projectId,name:'Panorama',document}});
  const run=await request('/canvases/'+canvas.data.id+'/run',{cookie:admin,key:randomUUID(),body:{version:1,expectedCost:12}});
  assert.equal((await terminal(admin,run.data.jobs[0].id)).status,'succeeded');
  assert.equal(captured.at(-1).data.size,'1792x768');
  const before=await state(admin);
  assert.equal((await submitImage({size:'16:9'})).status,400);
  assert.equal((await state(admin)).ledger.length,before.ledger.length);
 });
 await t.test('director stream previews before commit and publishes the saved version without user interaction',async()=>{
  const projectId=(await state(admin)).projects[0].id;
  const c=await request('/canvases',{cookie:admin,body:{name:'live',projectId}});
  const path='/canvases/'+c.data.id;
  assert.equal((await request(path+'/events',{cookie:alice})).status,404);
  const key=randomUUID(),body={version:1,instruction:'live',provider:'new-api',expectedCost:2,autoApply:true,live:true};
  const submitted=await request(path+'/direct',{cookie:admin,key,body});
  assert.equal(submitted.status,202);
  const id=submitted.data.jobs[0].id,abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),4000);
  let draft=false,settled=false;
  try{
   const r=await fetch(base+'/api'+path+'/events',{headers:{cookie:admin},signal:abort.signal});
   assert.equal(r.status,200);
   let buf='';
   for await(const data of r.body.pipeThrough(new TextDecoderStream())){
    const lines=(buf+data).split('\n\n');buf=lines.pop();
    for(const line of lines){
     const event=JSON.parse(line.slice(6));
     if(event.jobId!==id)continue;
     if(event.preview?.operations.length===1){
      draft=true;
      assert.equal((await request(path,{cookie:admin})).data.document.nodes.length,0);
      streamGate.resolve();
     }
     if(!event.preview)settled=true;
    }
    if(settled)break;
   }
  }finally{clearTimeout(timer);abort.abort();streamGate.resolve();}
  assert.ok(draft&&settled);
  const status=(await request(path+'/status?version=1',{cookie:admin})).data;
  assert.equal(status.canvas.version,2);
  assert.equal(status.canvas.document.nodes[0].id,'sky');
  assert.equal(status.jobs[0].result.execution.state,'applied');
  assert.equal((await request(path+'/status?version=2',{cookie:admin})).data.canvas,undefined);
  assert.equal((await request(path+'/direct',{cookie:admin,key,body})).data.jobs[0].id,id);
 });
 await t.test('dedicated tuzi image gateway handles a canvas run once and never replays a lost response on shared routes',async()=>{
  await stop();
  const calls=[];
  let finish;
  const ready=Promise.withResolvers();
  const pool=http.createServer(async(req,res)=>{
   assert.equal(req.headers.authorization,'Bearer test-pool');
   res.setHeader('content-type','application/json');
   if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'gpt-image-2',owned_by:'studio-pool'},{id:'unlisted-image'}]}));
   let raw='';for await(const chunk of req)raw+=chunk;
   calls.push(req.url);
   assert.equal(JSON.parse(raw).model,'gpt-image-2');
   if(calls.length===1){
    finish=()=>res.end(JSON.stringify({data:[{b64_json:png}]}));
    ready.resolve();
   }else if(['taskid-402','taskid-429'].includes(JSON.parse(raw).prompt)){res.statusCode=JSON.parse(raw).prompt.endsWith('402')?402:429;res.end(JSON.stringify({task_id:'provider-task',error:{message:'request state unavailable'}}));}
   else if(JSON.parse(raw).prompt==='failover')res.end(JSON.stringify({data:[{b64_json:png}]}));
   else res.destroy();
  });
  pool.listen(0,'127.0.0.1');await once(pool,'listening');
  try{
   await start('gpt-image-2',{MUSE_IMAGE_TUZI_BASE_URL:'http://127.0.0.1:'+pool.address().port,
    MUSE_IMAGE_TUZI_API_KEY:'test-pool',MUSE_IMAGE_TUZI_MODELS:'gpt-image-2',MUSE_UPSTREAM_TIMEOUT_MS:'5000'});
   const sync=await request('/admin/models/sync',{cookie:admin,body:{}});
   assert.equal(sync.status,200);
   assert.equal(sync.data.catalog.models.find(m=>m.id==='gpt-image-2').ownedBy,'studio-pool');
   assert.ok(!sync.data.catalog.models.some(m=>m.id==='unlisted-image'));
   const projectId=(await state(admin)).projects[0].id;
   const document={nodes:[{id:'p',type:'prompt',text:'Blue moon',x:0,y:0},{id:'i',type:'image',model:'gpt-image-2',size:'1024x1024',x:300,y:0}],edges:[{from:'p',to:'i'}]};
   const canvas=await request('/canvases',{cookie:admin,body:{projectId,name:'Pool',document}});
   const before=posts,key=randomUUID(),run=()=>request('/canvases/'+canvas.data.id+'/run',{cookie:admin,key,body:{version:1,expectedCost:12}});
   const first=await run();
   assert.equal(first.status,202);
   const id=first.data.jobs[0].id;
   await Promise.race([ready.promise,sleep(1600)]);
   assert.equal(calls.length,1);
   assert.equal((await request('/jobs/'+id,{cookie:admin})).data.status,'running');
   assert.equal((await run()).data.jobs[0].id,id);
   finish();
   const done=await terminal(admin,id);
   assert.equal(done.status,'succeeded');assert.equal(done.assets.length,1);
   assert.deepEqual((await state(admin)).ledger.filter(x=>x.job_id===id).map(x=>x.kind).sort(),['capture','hold']);
   const lost=await request('/jobs',{cookie:admin,key:randomUUID(),body:{kind:'image',projectId,prompt:'lost',model:'gpt-image-2',expectedCost:12}});
   assert.equal((await terminal(admin,lost.data.jobs[0].id)).status,'uncertain');
   assert.deepEqual(calls,['/v1/images/generations','/v1/images/generations']);
   assert.equal(posts,before);
   const channels=(await request('/admin/channels',{cookie:admin})).data.channels;
   const main=channels.find(channel=>channel.binding==='tuzi'),dedicated=channels.find(channel=>channel.binding==='imageTuzi');
   assert.ok(main&&dedicated);
   await request('/admin/channels/'+main.id,{cookie:admin,method:'PATCH',body:{priority:10}});
   await request('/admin/channels/'+dedicated.id,{cookie:admin,method:'PATCH',body:{priority:20}});
   const failover=await request('/jobs',{cookie:admin,key:randomUUID(),body:{kind:'image',projectId,prompt:'failover',model:'gpt-image-2',expectedCost:12}});
   assert.equal(failover.status,202);
   assert.equal((await terminal(admin,failover.data.jobs[0].id)).status,'succeeded');
   assert.equal(calls.length,3);
   assert.equal(calls.at(-1),'/v1/images/generations');
   assert.ok(captured.some(call=>call.data?.prompt==='failover'));
   assert.deepEqual((await state(admin)).ledger.filter(entry=>entry.job_id===failover.data.jobs[0].id).map(entry=>entry.kind).sort(),['capture','hold']);
   for(const status of [402,429]){
    await stop();
    const registry=openStore(dir);
    registry.run('UPDATE image_channels SET failures=0,retry_at=0,health=\'healthy\'');
    registry.db.close();
    await start('gpt-image-2',{MUSE_IMAGE_TUZI_BASE_URL:'http://127.0.0.1:'+pool.address().port,MUSE_IMAGE_TUZI_API_KEY:'test-pool',MUSE_IMAGE_TUZI_MODELS:'gpt-image-2',MUSE_UPSTREAM_TIMEOUT_MS:'5000'});
    const before=posts,backupCalls=calls.length,held=(await state(admin)).user.held;
    const unknown=await request('/jobs',{cookie:admin,key:randomUUID(),body:{kind:'image',projectId,prompt:'taskid-'+status,model:'gpt-image-2',expectedCost:12}});
    const task=await terminal(admin,unknown.data.jobs[0].id);
    assert.equal(task.status,'uncertain');assert.equal(posts,before+1);assert.equal(calls.length,backupCalls);
    assert.equal((await state(admin)).user.held,held+12);
    assert.ok(!(await state(admin)).ledger.some(entry=>entry.job_id===task.id&&entry.kind==='release'));
   }
  }finally{finish?.();pool.closeAllConnections();await new Promise(resolve=>pool.close(resolve));}
 });
 await t.test('suspension and password rotation revoke sessions',async()=>{const uid=(await state(bob)).user.id;await request('/admin/users/'+uid,{cookie:admin,method:'PATCH',body:{disabled:true}});assert.equal((await request('/state',{cookie:bob})).status,401);assert.equal((await request('/auth/login',{body:{username:'bob',password:'password-for-tests'}})).status,401);await request('/auth/password',{cookie:alice,body:{currentPassword:'password-for-tests',password:'changed-password-123'}});assert.equal((await request('/state',{cookie:alice})).status,401);const r=await request('/auth/login',{body:{username:'alice',password:'changed-password-123'}});assert.equal(r.status,200);await request('/auth/logout',{cookie:r.cookie,body:{}});assert.equal((await request('/state',{cookie:r.cookie})).status,401);});
 }finally{await stop();await new Promise(r=>mock.close(r));await rm(dir,{recursive:true,force:true});}
});
test('database migrations, append-only ledger and restart safety',async()=>{const dir=await mkdtemp(join(tmpdir(),'muse-db-'));try{let s=openStore(dir);const u=s.createUser('test','hash','member',20),p=s.get('SELECT id FROM projects WHERE user_id=?',u.id);const [job]=s.enqueue(u.id,[{kind:'image',model:'gpt-image-1',projectId:p.id,prompt:'Legacy image',params:{},cost:12,provider:'tuzi',providerEndpoint:'legacy-route'}],'migration-route','route-hash');
 assert.throws(()=>s.run('DELETE FROM ledger'));
 assert.throws(()=>s.run('UPDATE ledger SET amount=0'));s.run('PRAGMA user_version=6');s.db.close();
 s=openStore(dir);
 assert.equal(s.user(u.id).credits,20);
 assert.equal(s.get('PRAGMA user_version').user_version,8);
 assert.equal(s.get('SELECT historical FROM image_routes WHERE job_id=?',job.id).historical,1);s.db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE; CREATE TABLE users_old(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN (\'admin\',\'member\')),disabled INTEGER NOT NULL DEFAULT 0,credits INTEGER NOT NULL DEFAULT 0,held INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,CHECK(credits>=0 AND held>=0 AND held<=credits)); INSERT INTO users_old SELECT id,username,password_hash,CASE WHEN role=\'operator\' THEN \'member\' ELSE role END,disabled,credits,held,created_at FROM users; DROP TABLE users; ALTER TABLE users_old RENAME TO users; PRAGMA user_version=5; COMMIT;');s.db.close();
 s=openStore(dir);
 assert.equal(s.get('PRAGMA user_version').user_version,8);
 assert.equal(s.user(u.id).credits,20);
 assert.equal(s.all('PRAGMA foreign_key_check').length,0);s.db.exec('DROP TABLE registration_events; PRAGMA user_version=1;');s.db.close();
 s=openStore(dir);
 assert.equal(s.get('PRAGMA user_version').user_version,8);
 assert.equal(s.user(u.id).credits,20);s.db.exec('PRAGMA user_version=99;');s.db.close();
 assert.throws(()=>openStore(dir),/数据库版本/);}finally{await rm(dir,{recursive:true,force:true});}});
test('media download refuses private addresses and non-http protocols',async()=>{for(const ip of ['127.0.0.1','10.0.0.1','192.168.1.1','172.16.0.1','169.254.169.254','100.64.1.1','::1','::ffff:127.0.0.1','fc00::1','2001:db8::1'])assert.equal(publicIP(ip),false,ip);assert.equal(publicIP('8.8.8.8'),true);await assert.rejects(download('http://127.0.0.1:12345/test'),/内网/);await assert.rejects(download('file:///etc/passwd'),/不支持/);});

test('registration rate limit is persisted and gifts cannot be duplicated',async()=>{const dir=await mkdtemp(join(tmpdir(),'muse-registration-'));let s;try{s=openStore(dir);const limits={bucket:'network-hash',limit:1,globalLimit:2};s.createUser('one','hash','member',100,limits);assert.throws(()=>s.createUser('two','hash','member',100,limits),/注册过多/);assert.equal(s.get('SELECT count(*) n FROM users').n,1);assert.equal(s.get('SELECT sum(amount) n FROM ledger').n,100);s.db.close();s=openStore(dir);assert.throws(()=>s.createUser('two','hash','member',100,limits),/注册过多/);s.createUser('two','hash','member',100,{...limits,bucket:'second-network'});assert.throws(()=>s.createUser('three','hash','member',100,{...limits,bucket:'third-network'}),/名额已满/);}finally{s?.db.close();await rm(dir,{recursive:true,force:true});}});
