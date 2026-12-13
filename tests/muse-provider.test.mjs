import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createMuseProvider,validateMuseParams} from '../lib/muse-provider.mjs';

const KEY='test-provider-key';
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFcAAAAASUVORK5CYII=','base64');
const MP4=Buffer.from('00000018667479706d703432000000006d70343269736f6d','hex');
const LIMITS={MUSE2_ENABLED:'true',MUSE2_API_KEY:KEY,MUSE2_TIMEOUT_MS:2000,MUSE2_POLL_MS:10,MUSE2_CONCURRENCY:2};
const image={model:'muse-image',kind:'image',prompt:'灯光下的沙丘',jobId:'job_a'};
const video={model:'muse-video',kind:'video',prompt:'向前推进',jobId:'job_v'};
function send(res,body,status=200){
 res.writeHead(status,{'content-type':'application/json'});
 res.end(JSON.stringify(body));
}
async function mocked(t,handler,options={}){
 const calls=[];
 const server=http.createServer(async(req,res)=>{
  try{
   const chunks=[];
   for await(const chunk of req)chunks.push(chunk);
   const data=Buffer.concat(chunks).toString();
   const call={method:req.method,path:req.url,headers:req.headers,body:data?JSON.parse(data):null};
   calls.push(call);
   await handler(call,res,calls);
  }catch(error){res.destroy(error);}
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const address=server.address();
 t.after(async()=>{server.closeAllConnections();server.close();await once(server,'close');});
 const base=`http://127.0.0.1:${address.port}`;
 return {calls,base,provider:createMuseProvider({...LIMITS,MUSE2_BASE_URL:base+'/v1/',...options})};
}

test('model discovery uses public v1 and does not expose configuration secrets',async t=>{
 const {calls,provider}=await mocked(t,(_req,res)=>send(res,{data:[
  {id:'muse-video'},{id:'muse-image'},{id:'muse-spark'},{id:'alien-image'},{id:'muse-video'}
 ]}));
 const status=await provider.inspect();
 assert.equal(status.online,true);
 assert.equal(status.concurrency,2);
 assert.deepEqual(status.models.map(({id,kind})=>[id,kind]),[['muse-video','video'],['muse-image','image'],['muse-spark','agent']]);
 assert.equal(status.models[0].lastFrame,false);
 assert.equal(status.models[0].firstFrame,'prompt');
 assert.equal(status.models[0].parameterMode,'prompt');
 assert.equal(status.models[1].resolutions.length,0);
 assert.equal(calls[0].path,'/v1/models');
 assert.equal(calls[0].headers.authorization,`Bearer ${KEY}`);
 assert.ok(!JSON.stringify(status).includes(KEY));
 const missing=await createMuseProvider({...LIMITS,MUSE2_BASE_URL:'https://user:password@server.example'}).inspect();
 assert.equal(missing.online,false);
 assert.ok(!JSON.stringify(missing).includes('password'));
 assert.equal((await createMuseProvider({...LIMITS,MUSE2_ENABLED:'false'}).inspect()).enabled,false);
});

test('image task submits JSON once, persists its ID, polls, and downloads protected media',async t=>{
 const seen=[];
 let polls=0;
 const {calls,provider}=await mocked(t,({path},res)=>{
  if(path==='/v1/images/tasks')send(res,{id:'task_img',status:'queued'},202);
  else if(path==='/v1/images/tasks/task_img')send(res,++polls===1?{status:'processing',progress:40}:{status:'completed',progress:100,data:[{url:'http://some-public-setting.invalid/v1/media/output.png'}]});
  else if(path==='/v1/media/output.png'){res.setHeader('content-type','image/png');res.end(PNG);}
  else send(res,{},404);
 });
 const references=[{buffer:PNG,mime:'image/png'},{buffer:PNG,mime:'image/png'}];
 const result=await provider.generate({...image,references,params:{ratio:'16:9'},onSubmitted:id=>seen.push(id),onProgress:p=>seen.push(p)});
 assert.deepEqual(seen,['task_img',40,100]);
 assert.deepEqual(result,{buffer:PNG,mime:'image/png'});
 assert.deepEqual(calls.map(({method,path})=>[method,path]),[
  ['POST','/v1/images/tasks'],['GET','/v1/images/tasks/task_img'],['GET','/v1/images/tasks/task_img'],['GET','/v1/media/output.png']
 ]);
 assert.equal(calls[0].headers['idempotency-key'],'job_a');
 assert.deepEqual(calls[0].body,{model:'muse-image',prompt:image.prompt,aspect_ratio:'16:9',response_format:'url',images:references.map(ref=>'data:image/png;base64,'+ref.buffer.toString('base64'))});
 assert.equal(calls.at(-1).headers.authorization,`Bearer ${KEY}`);
});

test('video start and restart use the actual video queue contract',async t=>{
 const {calls,provider}=await mocked(t,({path},res)=>{
  if(path==='/v1/videos')send(res,{task_id:'task_vid',status:'queued'});
  else if(path==='/v1/videos/task_vid')send(res,{status:'completed',video:{url:'/v1/media/out.mp4'}});
  else if(path==='/v1/media/out.mp4')res.end(MP4);
  else send(res,{},404);
 });
 const JPEG=Buffer.from('ffd8ffffd9','hex');
 const refs=[{buffer:PNG,mime:'image/png'},{buffer:JPEG,mime:'image/jpeg',role:'first_frame'}];
 const generated=await provider.generate({...video,references:refs,params:{ratio:'9:16',duration:6,resolution:'1080p'},onSubmitted:id=>assert.equal(id,'task_vid')});
 assert.deepEqual(generated,{buffer:MP4,mime:'video/mp4'});
 assert.deepEqual(await provider.generate({model:video.model,kind:video.kind,upstreamId:'task_vid'}),generated);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
 assert.equal(calls[0].headers['idempotency-key'],undefined);
 assert.deepEqual(calls[0].body,{model:'muse-video',aspect_ratio:'9:16',duration:6,resolution:'1080p',prompt:video.prompt,images:['data:image/jpeg;base64,'+JPEG.toString('base64'),'data:image/png;base64,'+PNG.toString('base64')]});
});

test('invalid settings and unsupported reference roles are refused before submission',async t=>{
 const {calls,provider}=await mocked(t,(_req,res)=>send(res,{},500));
 for(const input of [
  {...video,references:[{buffer:PNG,mime:'image/png',role:'last_frame'}]},
  {...video,params:{duration:0}},
  {...image,params:{size:'1024x1024'}},
  {...image,params:{n:2}},
  {...image,params:{resolution:'2K'}},
  {...image,references:[{buffer:PNG,mime:'image/jpeg'}]},
  {...image,references:[null]}
 ])await assert.rejects(provider.generate(input),e=>e.definite&&e.http===400);
 assert.equal(calls.length,0);
 assert.deepEqual(validateMuseParams('muse-video','video',{ratio:'16:9',duration:8},2),{model:'muse-video',aspect_ratio:'16:9',duration:8});
});

test('terminal failure differs from ambiguous paid responses and detached local waiting',async t=>{
 const {calls,provider}=await mocked(t,({path},res)=>{
  if(path==='/v1/videos')send(res,{error:{message:KEY}},502);
  else if(path.endsWith('/task_failed'))send(res,{status:'failed',error:KEY});
  else if(path.endsWith('/task_restart'))send(res,{status:'failed',error_code:'server_restarted'});
  else if(path.endsWith('/task_active'))send(res,{status:'processing',progress:30});
  else send(res,{},404);
 });
 await assert.rejects(provider.generate(video),e=>!e.definite&&e.http===502&&!e.message.includes(KEY));
 await assert.rejects(provider.generate({...video,upstreamId:'task_failed'}),e=>e.terminal&&e.definite&&!e.message.includes(KEY));
 await assert.rejects(provider.generate({...video,upstreamId:'task_restart'}),e=>!e.terminal&&!e.definite);
 await assert.rejects(provider.generate({...video,upstreamId:'task_missing'}),e=>!e.terminal&&!e.definite&&e.http===404);
 const abort=new AbortController();
 await assert.rejects(provider.generate({...video,upstreamId:'task_active',signal:abort.signal,onProgress:()=>abort.abort()}),e=>!e.terminal&&!e.definite);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
});

test('protected media cannot redirect to another private HTTP service or private HTTPS URL',async t=>{
 let target;
 const {base,calls,provider}=await mocked(t,({path},res)=>{
  if(path==='/v1/videos/task_video')send(res,{status:'completed',video:{url:'/v1/media/out.mp4'}});
  else if(path==='/v1/media/out.mp4'){res.writeHead(307,{location:target});res.end();}
  else send(res,{error:'must not reach this endpoint'},500);
 });
 for(const targetUrl of [base+'/internal','https://127.0.0.1:9122/internal']){
  target=targetUrl;
  await assert.rejects(provider.generate({...video,upstreamId:'task_video'}),/媒体下载失败/);
 }
 assert.ok(!calls.some(({path})=>path==='/internal'));
});

test('muse-spark returns completion text and dispatches no tools',async t=>{
 const {calls,provider}=await mocked(t,(_req,res)=>send(res,{choices:[{message:{content:'{"summary":"分镜规划"}'}}]}));
 const messages=[{role:'system',content:'只返回 JSON'},{role:'user',content:'列出镜头'}];
 assert.deepEqual(await provider.generate({kind:'agent',model:'muse-spark',messages}),{text:'{"summary":"分镜规划"}'});
 assert.deepEqual(calls.map(({path,body})=>[path,body]),[['/v1/chat/completions',{model:'muse-spark',stream:false,messages}]]);
});
