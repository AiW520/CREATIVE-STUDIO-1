import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile,unlink,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../lib/db.mjs';
import {createWorker} from '../lib/worker.mjs';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function terminal(store,id){for(let i=0;i<150;i++){const j=store.get('SELECT * FROM jobs WHERE id=?',id);if(!['queued','running'].includes(j.status))return j;await delay(20);}throw new Error('worker timed out');}
test('storage failure keeps paid response and resumes without another upstream POST',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'muse-storage-'));const store=openStore(dir);let posts=0,worker;
 const upstream=http.createServer(async(req,res)=>{for await(const _ of req){}posts++;res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{b64_json:png}]}));});
 upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
 const config={baseUrl:'http://127.0.0.1:'+upstream.address().port,apiKey:'fake',timeout:1000,pollInterval:10,pollDeadline:1000,mediaDir:join(dir,'assets'),storageLimit:1,concurrency:2};
 const u=store.createUser('storage','unused','member',100),projectId=store.get('SELECT id FROM projects WHERE user_id=?',u.id).id;
 const enqueue=key=>store.enqueue(u.id,[{kind:'image',model:'test',projectId,prompt:'storage test',params:{size:'1024x1024'},cost:12}],key,key)[0];
 try{
  worker=createWorker(store,config);const job=enqueue('quota-test');worker.pump();
  let j=await terminal(store,job.id);assert.equal(j.status,'uncertain');assert.match(j.error,/空间不足/);assert.ok(JSON.parse(j.result)._pendingMedia);assert.equal(store.user(u.id).held,12);assert.equal(store.user(u.id).credits,100);assert.deepEqual(await readdir(config.mediaDir),[]);
  // Simulate process restart with capacity restored, retaining the cached upstream response.
  worker.stop();config.storageLimit=1_000_000;worker=createWorker(store,config);worker.resume(job.id);j=await terminal(store,job.id);
  assert.equal(j.status,'succeeded');assert.equal(posts,1);assert.equal(store.user(u.id).held,0);assert.equal(store.user(u.id).credits,88);
  const originalDir=config.mediaDir;config.mediaDir=join(dir,'blocked-path');await writeFile(config.mediaDir,'not a directory');
  const diskJob=enqueue('disk-test');worker.pump();j=await terminal(store,diskJob.id);assert.equal(j.status,'uncertain');assert.ok(JSON.parse(j.result)._pendingMedia);assert.equal(store.user(u.id).held,12);
  await unlink(config.mediaDir);config.mediaDir=originalDir;worker.resume(diskJob.id);assert.equal((await terminal(store,diskJob.id)).status,'succeeded');assert.equal(posts,2);assert.equal(store.user(u.id).credits,76);assert.equal(store.user(u.id).held,0);
  assert.equal(store.get("SELECT count(*) n FROM ledger WHERE kind='capture'").n,2);
 }finally{worker?.stop();await new Promise(r=>upstream.close(r));store.db.close();await rm(dir,{recursive:true,force:true});}
});
test('six users share bounded concurrency and retain separate balances and files',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'muse-concurrency-'));const store=openStore(dir);let active=0,peak=0,posts=0,worker;
 const upstream=http.createServer(async(req,res)=>{for await(const _ of req){}active++;peak=Math.max(peak,active);posts++;await delay(80);active--;res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{b64_json:png}]}));});upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
 try{
  worker=createWorker(store,{baseUrl:'http://127.0.0.1:'+upstream.address().port,apiKey:'fake',timeout:1000,pollInterval:10,pollDeadline:1000,mediaDir:join(dir,'assets'),storageLimit:1_000_000,concurrency:2});
  const users=Array.from({length:6},(_,i)=>store.createUser('user'+i,'unused','member',100));
  const jobs=users.flatMap(u=>{const projectId=store.get('SELECT id FROM projects WHERE user_id=?',u.id).id;return store.enqueue(u.id,[0,1].map(i=>({kind:'image',model:'test',projectId,prompt:'user image '+i,params:{size:'1024x1024'},cost:12})),'same-key','same-hash');});worker.pump();
  const outcomes=await Promise.all(jobs.map(j=>terminal(store,j.id)));assert.ok(outcomes.every(j=>j.status==='succeeded'));assert.equal(posts,12);assert.equal(peak,2);
  for(const u of users){assert.equal(store.user(u.id).credits,76);assert.equal(store.user(u.id).held,0);assert.equal(store.get('SELECT count(*) n FROM assets WHERE user_id=?',u.id).n,2);assert.equal(store.get("SELECT count(*) n FROM ledger WHERE user_id=? AND kind='capture'",u.id).n,2);}
 }finally{worker?.stop();await new Promise(r=>upstream.close(r));store.db.close();await rm(dir,{recursive:true,force:true});}
});
