import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
import {openStore,STUDIO_SCHEMA} from '../lib/db.mjs';
import {createWorker} from '../lib/worker.mjs';
import {jobRouting} from '../lib/job-routing.mjs';

test('v3 provider records and v4 canvas history survive upgrade to v5',async()=>{
 for(const version of [3,4]){
  const dir=await mkdtemp(join(tmpdir(),'muse-migration-'));
  let store;
  try{
   store=openStore(dir);
   const u=store.createUser('legacy','hash','member',50);
   const p=store.get('SELECT id FROM projects WHERE user_id=?',u.id);
   store.run('INSERT INTO canvases VALUES(?,?,?,?,?,?,?)','canvas',u.id,p.id,'Legacy','{"nodes":[],"edges":[]}',2,'2026-12-13');
   const [job]=store.enqueue(u.id,[{kind:'image',model:'muse-image',projectId:p.id,cost:12,prompt:'Legacy',params:version===4?{provider:'muse'}:{},provider:'muse2',providerEndpoint:'pinned'}],'migration','hash');
   if(version===3)store.db.exec('DROP TRIGGER canvas_snapshot_create; DROP TRIGGER canvas_snapshot_update; DROP TABLE canvas_revisions; DROP TABLE canvas_tool_audit; PRAGMA user_version=3;');
   else store.db.exec('ALTER TABLE jobs DROP COLUMN provider; ALTER TABLE jobs DROP COLUMN provider_endpoint; PRAGMA user_version=4;');
   store.db.close();store=openStore(dir);
   assert.equal(store.get('PRAGMA user_version').user_version,STUDIO_SCHEMA);
   assert.equal(store.get('SELECT version FROM canvas_revisions WHERE canvas_id=?','canvas').version,2);
   const migrated=store.get('SELECT * FROM jobs WHERE id=?',job.id);
   assert.equal(migrated.provider,version===3?'muse2':'muse');
   assert.equal(migrated.provider_endpoint,version===3?'pinned':'legacy');
   assert.equal(store.user(u.id).held,12);
  }finally{store?.db.close();await rm(dir,{recursive:true,force:true});}
 }
});

test('MUSE-2 images use their pinned API even after the default changes',async()=>{
 const requests=[];
 const upstream=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  requests.push([req.method,req.url,req.headers.authorization,chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null]);
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify(req.method==='POST'?{id:'muse-result'}:{status:'failed',error_code:'provider_error'}));
 });
 upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
 const base='http://127.0.0.1:'+upstream.address().port;
 const env={MUSE_IMAGE_PROVIDER:'muse2',MUSE_2_BASE_URL:base,MUSE_2_API_KEY:'muse-key',MUSE_NEW_API_BASE_URL:base+'/tuzi',MUSE_NEW_API_KEY:'tuzi-key'};
 const initial=jobRouting(env,{configured:false});
 const next=jobRouting({...env,MUSE_IMAGE_PROVIDER:'tuzi'},{configured:false});
 const dir=await mkdtemp(join(tmpdir(),'muse-route-')),store=openStore(dir);
 const worker=createWorker(store,{apiKey:'tuzi-key',timeout:1000,pollInterval:10,pollDeadline:1500,concurrency:1},next);
 try{
  assert.equal(initial.provider('image'),'muse2');
  assert.equal(initial.provider('video'),'tuzi');
  assert.equal(initial.provider('agent'),'tuzi');
  const u=store.createUser('test','hash','member',50);
  const p=store.get('SELECT id FROM projects WHERE user_id=?',u.id);
  const [job]=store.enqueue(u.id,[{kind:'image',model:'muse-image',projectId:p.id,prompt:'Compose a frame',cost:12,params:{size:'auto'},provider:'muse2',providerEndpoint:initial.pairs.muse2.fingerprint}],'route','hash');
  worker.pump();
  const get=()=>store.get('SELECT * FROM jobs WHERE id=?',job.id);
  for(let i=0;i<100&&get().status!=='failed';i++)await delay(15);
  assert.equal(get().status,'failed');
  assert.equal(store.user(u.id).held,0);
  assert.deepEqual(requests,[['POST','/v1/images/generations','Bearer muse-key',{model:'muse-image',prompt:'Compose a frame',n:1,size:'auto',async:true,response_format:'b64_json'}],['GET','/v1/images/tasks/muse-result','Bearer muse-key',null]]);
  const moved=jobRouting({...env,MUSE_2_BASE_URL:base+'/elsewhere'},{configured:false});
  assert.equal(moved.resolve(job),null);
  assert.equal(next.resolve({...job,provider:'tuzi',provider_endpoint:'legacy'}),null);
 }finally{worker.stop();upstream.closeAllConnections();await new Promise(done=>upstream.close(done));store.db.close();await rm(dir,{recursive:true,force:true});}
});

test('Tuzi GPT Image 2 stores base64 generations and sends multipart reference edits',async()=>{
 const requests=[],png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
 const upstream=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  requests.push({path:req.url,raw:Buffer.concat(chunks).toString()});
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({data:[{b64_json:png}]}));
 });
 upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
 const route=jobRouting({MUSE_NEW_API_BASE_URL:'http://127.0.0.1:'+upstream.address().port,MUSE_NEW_API_KEY:'test-key'},{configured:false});
 const dir=await mkdtemp(join(tmpdir(),'muse-image2-')),store=openStore(dir);
 const worker=createWorker(store,{mediaDir:join(dir,'assets'),storageLimit:1000000,timeout:3000,concurrency:1},route);
 try{
  const u=store.createUser('test','hash','member',50);
  const p=store.get('SELECT id FROM projects WHERE user_id=?',u.id);
  const submit=async(key,params)=>{
   const [job]=store.enqueue(u.id,[{kind:'image',model:'gpt-image-2',projectId:p.id,prompt:'Moon',cost:12,params,provider:'tuzi',providerEndpoint:route.pairs.tuzi.fingerprint}],key,key);
   worker.pump();
   const get=()=>store.get('SELECT status,result FROM jobs WHERE id=?',job.id);
   for(let i=0;i<200&&['running','queued'].includes(get().status);i++)await delay(20);
   assert.equal(get().status,'succeeded');
   return JSON.parse(get().result).assetIds[0];
  };
  const assetId=await submit('create',{size:'1536x1024'});
  await submit('edit',{assetId,size:'auto'});
  assert.deepEqual(requests.map(r=>r.path),['/v1/images/generations','/v1/images/edits']);
  assert.deepEqual(JSON.parse(requests[0].raw),{model:'gpt-image-2',prompt:'Moon',size:'1536x1024',n:1,response_format:'b64_json'});
  assert.match(requests[1].raw,/name="response_format"\r\n\r\nb64_json/);
  assert.match(requests[1].raw,/name="image"; filename=/);
  assert.equal(store.user(u.id).held,0);
 }finally{worker.stop();upstream.closeAllConnections();await new Promise(done=>upstream.close(done));store.db.close();await rm(dir,{recursive:true,force:true});}
});

test('tuzi image pool pins new jobs only and never moves previously accepted work',()=>{
 const env={MUSE_NEW_API_BASE_URL:'http://localhost:3210',MUSE_NEW_API_KEY:'main',
  MUSE_IMAGE_TUZI_BASE_URL:'http://localhost:13210/',MUSE_IMAGE_TUZI_API_KEY:'pool',
  MUSE_IMAGE_TUZI_MODELS:'gpt-image-2'};
 const routing=jobRouting(env,{configured:false});
 const shared=routing.pairs.tuzi,pool=routing.pairs.imageTuzi;
 assert.equal(routing.destination('tuzi','image','gpt-image-2'),pool);
 for(const [kind,model] of [['image','gpt-image-1'],['video','MiniMax-H3'],['agent','gpt-4o-mini']]){
  assert.equal(routing.destination('tuzi',kind,model),shared);
 }
 const job={kind:'image',provider:'tuzi',model:'gpt-image-2',upstream_id:'accepted',provider_endpoint:shared.fingerprint};
 assert.equal(routing.resolve(job),shared);
 job.provider_endpoint=pool.fingerprint;
 assert.equal(routing.resolve(job),pool);
 assert.equal(routing.resolve({...job,kind:'video'}),null);
 const changed=jobRouting({...env,MUSE_IMAGE_TUZI_MODELS:'gpt-image-1'},{configured:false});
 assert.equal(changed.resolve(job).key,'pool');
 const moved=jobRouting({...env,MUSE_IMAGE_TUZI_BASE_URL:'https://other.example'},{configured:false});
 assert.equal(moved.resolve(job),null);
 assert.throws(()=>jobRouting({...env,MUSE_IMAGE_TUZI_API_KEY:''},{configured:false}));
 assert.throws(()=>jobRouting({...env,MUSE_IMAGE_TUZI_MODELS:'MiniMax-H3'},{configured:false}));
 assert.throws(()=>jobRouting({...env,MUSE_IMAGE_TUZI_BASE_URL:env.MUSE_NEW_API_BASE_URL+'/'},{configured:false}));
});
