import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
const listen=async s=>{s.listen(0,'127.0.0.1');await once(s,'listening');return 'http://127.0.0.1:'+s.address().port;};
const close=async s=>{s.closeAllConnections?.();await new Promise(resolve=>s.close(resolve));};
const n=(id,type,extra={})=>({id,type,x:0,y:0,...extra});
const edge=(from,to)=>({from,to});
test('studio media DAG, recovery, local regeneration, director preview and film',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'muse-studio-test-'));
 let child,logs='',mp4,holding=false,chatGate;
 const sent=[],upstreamJobs=new Map();
 try{
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=s=64x48:r=24:d=0.5','-c:v','libx264','-threads','1',join(dir,'source.mp4')]);
  mp4=await readFile(join(dir,'source.mp4'));
 }catch{t.diagnostic('FFmpeg unavailable; film encoding subcheck skipped');mp4=Buffer.from('0000ftypisomtestfixture');}
 const mock=http.createServer(async(req,res)=>{
  const path=req.url;
  const json=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json'});return res.end(JSON.stringify(value));};
  if(req.headers.authorization!=='Bearer test-muse-key')return json({},401);
  if(path==='/v1/models')return json({data:['muse-image','muse-video','muse-spark'].map(id=>({id}))});
  if(path.startsWith('/v1/media/'))return res.end(path.endsWith('.png')?png:mp4);
  if(req.method==='POST'){
   const chunks=[];for await(const x of req)chunks.push(x);
   const b=JSON.parse(Buffer.concat(chunks));
   sent.push([path,b]);
   if(path==='/v1/chat/completions'){
    const ctx=JSON.parse(b.messages.at(-1).content);
    if(ctx.instruction==='conflict')await chatGate;
    const operations=ctx.instruction==='reply'?[]:ctx.instruction==='invalid'?[{tool:'delete_node',id:'p'}]
     :[{tool:'create_node',node:n('note-1','note')},{tool:'connect_nodes',from:'note-1',to:'p'}];
    return json({choices:[{message:{content:JSON.stringify({summary:'Director response',operations})}}]});
   }
   const id='remote-'+sent.length;upstreamJobs.set(id,{path,b});return json({id,status:'queued'});
  }
  const row=upstreamJobs.get(path.split('/').at(-1));
  if(!row)return json({},404);
  if(holding&&row.b.prompt.includes('hold'))return json({status:'processing'});
  if(row.b.prompt.includes('fail'))return json({status:'failed'});
  const url=row.path.endsWith('/videos')?'/v1/media/result.mp4':'/v1/media/result.png';
  return json({status:'completed',data:[{url}],video:{url}});
 });
 const upstream=await listen(mock),probe=http.createServer(),base=await listen(probe);await close(probe);
 let cookie;
 async function call(path,b,options={}){
  const headers={'X-Muse-Request':'1','content-type':'application/json',...(cookie?{cookie}:{}),...(options.key?{'Idempotency-Key':options.key}:{})};
  const r=await fetch(base+'/api'+path,{method:options.method??(b?'POST':'GET'),headers,body:b?JSON.stringify(b):undefined});
  const data=r.headers.get('content-type')?.startsWith('video/')?Buffer.from(await r.arrayBuffer()):await r.json();
  return {status:r.status,data,cookie:r.headers.get('set-cookie')?.split(';')[0]};
 }
 async function start(){
  child=spawn(process.execPath,['server.mjs'],{env:{...process.env,MUSE_API_PORT:new URL(base).port,MUSE_BIND:'127.0.0.1',MUSE_DATA_DIR:dir,MUSE_ADMIN_USER:'admin',MUSE_ADMIN_PASSWORD:'test-password-123',MUSE_INITIAL_CREDITS:'2000',MUSE2_ENABLED:'true',MUSE2_BASE_URL:upstream,MUSE2_API_KEY:'test-muse-key',MUSE2_TIMEOUT_MS:'8000',MUSE2_POLL_MS:'15'},stdio:['ignore','pipe','pipe']});
  for(const stream of [child.stdout,child.stderr])stream.on('data',x=>{logs+=x;});
  for(let i=0;i<100;i++){try{if((await fetch(base+'/healthz')).ok)return;}catch{}await delay(25);}
  assert.fail(logs);
 }
 async function stop(){if(child?.exitCode===null){const exited=once(child,'exit');child.kill('SIGTERM');await exited;}child=null;}
 async function poll(job,states=['succeeded','failed','uncertain','cancelled']){
  for(let i=0;i<200;i++){const r=await call('/jobs/'+job.id);if(states.includes(r.data.status))return r.data;await delay(25);}
  assert.fail('job stalled '+job.id+' '+logs);
 }
 try{
  await start();
  cookie=(await call('/auth/login',{username:'admin',password:'test-password-123'})).cookie;assert.ok(cookie);
  const state=(await call('/state')).data,projectId=state.projects[0].id;
  const modelStatus=(await call('/muse')).data;assert.equal(modelStatus.online,true);assert.ok(!JSON.stringify(modelStatus).includes('test-muse-key'));
  const ref=(await call('/assets',{projectId,name:'reference.png',data:png.toString('base64')})).data;
  const nodes=[n('p','prompt',{text:'Main shot'}),n('r','asset',{assetId:ref.id}),n('i','image',{provider:'muse',model:'muse-image'}),n('v','video',{provider:'muse',model:'muse-video',duration:5}),n('review','review'),n('t','timeline')];
  const document={nodes,edges:[edge('p','i'),edge('r','i'),edge('p','v'),edge('i','v'),edge('v','review'),edge('review','t')]};
  const creation=await call('/canvases',{projectId,name:'Film',document});assert.equal(creation.status,201);
  const path='/canvases/'+creation.data.id,key=randomUUID(),request={version:1,expectedCost:92};
  assert.equal((await call(path+'/film')).status,409);
  assert.deepEqual((await call(path+'/preview',{version:1})).data.nodes,['i','v']);
  const run=await call(path+'/run',request,{key});assert.equal(run.status,202,JSON.stringify(run.data));
  assert.equal((await call(path+'/run',request,{key})).data.runId,run.data.runId);
  const results=await Promise.all(run.data.jobs.map(j=>poll(j)));
  assert.deepEqual(results.map(j=>j.status),['succeeded','succeeded']);
  assert.deepEqual(sent.map(([p])=>p),['/v1/images/tasks','/v1/videos']);
  assert.equal(sent[0][1].images[0],'data:image/png;base64,'+png.toString('base64'));
  assert.equal(sent[1][1].images.length,1);
  assert.deepEqual((await call(path+'/preview',{version:1})).data,{cost:0,nodes:[],cached:['i','v']});
  document.nodes=nodes.map(x=>x.id==='review'?{...x,locked:true,assetId:results[1].assets[0].id,fields:{order:'1',duration:'0.2'}}:x);
  assert.equal((await call(path,{version:1,document},{method:'PATCH'})).status,200);
  if(mp4.length>100){
   const f=await call(path+'/film?timeline=t');
   assert.equal(f.status,200,JSON.stringify(f.data).slice(0,400));
   assert.equal(f.data.subarray(4,8).toString(),'ftyp');
   await writeFile(join(dir,'film.mp4'),f.data);
   const duration=Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=nokey=1:noprint_wrappers=1',join(dir,'film.mp4')]).toString());
   assert.ok(duration>=0.1&&duration<0.4);
  }
  const direct=await call(path+'/direct',{version:2,instruction:'Add a note',provider:'muse',expectedCost:2},{key:randomUUID()});
  assert.equal(direct.status,202);
  const d=await poll(direct.data.jobs[0]);assert.equal(d.status,'succeeded');
  const operations=JSON.parse(d.result.text).operations;
  assert.equal((await call(path+'/tools',{version:2,operations:[{tool:'run_workflow'}]})).status,400);
  const preview=await call(path+'/tools',{version:2,operations});assert.equal(preview.status,200);
  assert.equal((await call(path+'/tools',{version:2,operations:[{tool:'update_node',id:'i',patch:{locked:true}}]})).status,400);
  assert.equal((await call('/assets/'+ref.id,{deleted:true},{method:'PATCH'})).status,409);
  assert.equal((await call(path+'/history')).data.previews.length,1);
  assert.equal((await call(path+'/history?version=1')).data.document.nodes.find(n=>n.id==='review').assetId,'');
  assert.equal((await call(path)).data.document.nodes.length,nodes.length);
  assert.equal((await call(path,{version:2,document:preview.data.document},{method:'PATCH'})).status,200);
  document.nodes=preview.data.document.nodes.map(x=>x.id==='i'?{...x,text:'hold revised still'}:x);document.edges=preview.data.document.edges;
  assert.equal((await call(path,{version:3,document},{method:'PATCH'})).status,200);
  assert.deepEqual(new Set((await call(path+'/status')).data.stale),new Set(['i','v']));
  holding=true;
  const next=await call(path+'/run',{version:4,nodeIds:['i'],expectedCost:12},{key:randomUUID()});assert.equal(next.status,202);
  const wait=async()=>{for(let i=0;i<100;i++){if((await call('/jobs/'+next.data.jobs[0].id)).data.upstream_id)return;await delay(20);}assert.fail(logs);};
  await wait();const count=sent.length;await stop();holding=false;await start();
  const resumed=await poll(next.data.jobs[0]);assert.equal(resumed.status,'succeeded');assert.equal(sent.length,count);assert.equal((await call(path)).data.version,4);
  assert.equal((await call(path)).data.document.nodes.find(x=>x.id==='review').assetId,results[1].assets[0].id);
  assert.deepEqual((await call(path+'/preview',{version:4})).data.nodes,['v']);
  document.nodes=document.nodes.map(x=>x.id==='i'?{...x,text:'fail new still'}:x);
  assert.equal((await call(path,{version:4,document},{method:'PATCH'})).status,200);
  const failure=await call(path+'/run',{version:5,expectedCost:92},{key:randomUUID()});
  const failed=await Promise.all(failure.data.jobs.map(j=>poll(j)));
  assert.deepEqual(failed.map(j=>j.status),['failed','cancelled']);assert.equal(sent.at(-1)[0],'/v1/images/tasks');
  const chatCanvas=(await call('/canvases',{projectId,name:'Chat',document:{nodes:[n('p','prompt',{text:'Old prompt',fields:{camera:'wide',tone:'warm'}})],edges:[]}})).data;
  const chatPath='/canvases/'+chatCanvas.id,chatKey=randomUUID();
  const chat={version:1,instruction:'create',provider:'muse',expectedCost:2,autoApply:true,selected:['p']};
  const submit=async overrides=>{
   const r=await call(chatPath+'/direct',{...chat,...overrides},{key:randomUUID()});
   assert.equal(r.status,202,JSON.stringify(r.data));
   return poll(r.data.jobs[0]);
  };
  const review=await submit({selected:[]});
  assert.equal(review.result.execution.state,'review');
  assert.equal((await call(chatPath)).data.version,1);
  const first=await call(chatPath+'/direct',chat,{key:chatKey});
  const applied=await poll(first.data.jobs[0]);
  assert.deepEqual(applied.result.execution,{state:'applied',version:2,targets:['note-1','p'],count:2});
  assert.equal((await call(chatPath+'/direct',chat,{key:chatKey})).data.jobs[0].id,applied.id);
  assert.equal((await call(chatPath+'/direct',{...chat,instruction:'different'},{key:chatKey})).status,409);
  assert.equal((await call(chatPath+'/history')).data.previews.length,1);
  assert.equal((await call(chatPath+'/history?version=1')).data.document.nodes.length,1);
  assert.equal((await call(chatPath)).data.document.nodes.length,2);
  assert.equal((await submit({version:2,instruction:'reply'})).result.execution.state,'reply');
  const sentContext=JSON.parse(sent.at(-1)[1].messages.at(-1).content);
  assert.equal(sentContext.canvas.nodes[0].fields.camera,'wide');
  assert.ok(sentContext.history.some(h=>h.execution==='applied'));
  assert.equal((await submit({version:2,instruction:'invalid'})).result.execution.state,'invalid');
  let release;
  chatGate=new Promise(resolve=>{release=resolve;});
  let pending;
  try{
   const response=await call(chatPath+'/direct',{...chat,version:2,instruction:'conflict'},{key:randomUUID()});
   assert.equal(response.status,202);
   pending=response.data.jobs[0];
   const curr=(await call(chatPath)).data;
   curr.document.nodes[0].text='Human edit';
   assert.equal((await call(chatPath,{version:2,document:curr.document},{method:'PATCH'})).status,200);
  }finally{release();}
  assert.equal((await poll(pending)).result.execution.state,'conflict');
  assert.equal((await call(chatPath)).data.document.nodes[0].text,'Human edit');
  const balance=(await call('/state')).data.user.credits,requests=sent.length;
  const local=await submit({version:3,provider:'local',expectedCost:0,instruction:'创建角色：小舟',selected:[]});
  assert.equal(local.result.execution.state,'applied');
  assert.equal((await call(chatPath+'/status')).data.jobs.find(j=>j.id===local.id).result.execution.version,4);
  const attachKey=randomUUID();
  const input={version:4,provider:'local',expectedCost:0,instruction:'创建图片工作流',selected:[],assetIds:[ref.id],autoApply:true};
  const attach=async b=>call(chatPath+'/direct',b,{key:attachKey});
  const attached=await poll((await attach(input)).data.jobs[0]);
  assert.equal(attached.result.execution.state,'applied');
  const after=(await call(chatPath)).data.document;
  const binding=after.nodes.find(n=>n.assetId===ref.id),image=after.nodes.find(n=>n.type==='image');
  assert.ok(after.edges.some(e=>e.from===binding.id&&e.to===image.id));
  assert.equal((await attach(input)).data.jobs[0].id,attached.id);
  assert.equal((await attach({...input,assetIds:[]})).status,409);
  assert.equal((await submit({...input,version:5,selected:[image.id],instruction:'添加参考素材'})).result.execution.state,'reply');
  assert.equal((await call(chatPath)).data.document.nodes.filter(n=>n.assetId===ref.id).length,1);
  assert.equal((await call('/state')).data.user.credits,balance);
  assert.equal(sent.length,requests);
 }finally{await stop();await close(mock);await rm(dir,{recursive:true,force:true});}
});
