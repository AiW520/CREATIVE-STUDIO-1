import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {openStore} from '../lib/db.mjs';
import {createWorker} from '../lib/worker.mjs';
import {SEEDANCE,SEED_TASKS} from '../lib/seedance.mjs';
import {saveMedia} from '../lib/media.mjs';
import {finalDirectorText} from '../lib/director.mjs';
import {graphTools,planGraph,validateGraph} from '../lib/studio-graph.mjs';
import {attachmentContext,directorContent,referenceAssets,withAttachments} from '../lib/studio-references.mjs';

const picture={id:'photo',name:'photo.jpg',project_id:'p',mime:'image/jpeg',bytes:1000};
const movie={...picture,id:'clip',name:'clip.mp4',mime:'video/mp4'};

test('references are limited to eligible project media',()=>{
 const records=[picture,movie,{...movie,id:'second'},{...picture,id:'other',project_id:'q'},
  {...picture,id:'deleted',deleted:1},{...picture,id:'large',bytes:30*1024*1024}];
 const store={owned:(table,user,id)=>records.find(a=>a.id===id)};
 const check=(ids,opts)=>referenceAssets(store,'u','p',ids,opts);
 assert.deepEqual(check(['photo','clip']),[picture,movie]);
 for(const ids of [['other'],['deleted'],['photo','photo'],['clip','second'],['photo','large']])assert.throws(()=>check(ids));
 assert.throws(()=>check(['clip'],{video:false}));
 assert.throws(()=>check(['photo','clip'],{max:1}));
});

test('director binds only requested references, preserves a motion note and reuses existing assets',()=>{
 const doc={nodes:[{id:'ref-1',type:'asset',assetId:'photo',x:48,y:48}],edges:[]};
 const attachments=attachmentContext(doc,[picture,movie]);
 assert.deepEqual(attachments.map(a=>a.id),['ref-1','ref-2']);
 const params={attachments,assetIds:['photo','clip']};
 const plan={summary:'清晨',references:[{id:'ref-1',targets:['i']},{id:'ref-2',role:'运镜',targets:['m']}],
  operations:[{tool:'create_node',node:{id:'i',type:'image',x:48,y:488,text:'清晨'}},
   {tool:'create_node',node:{id:'m',type:'video',x:48,y:900,text:'仅作运镜笔记'}}]};
 const raw='diagnostics\n'+JSON.stringify(plan);
 const {operations,trusted}=withAttachments(doc,params,JSON.parse(finalDirectorText(raw)));
 assert.equal(trusted.size,1);
 const next=graphTools(doc,operations,validateGraph);
 assert.equal(next.nodes.length,4);
 assert.equal(next.nodes.find(n=>n.id==='m').type,'note');
 assert.ok(next.nodes.find(n=>n.id==='i').x>=360);
 assert.deepEqual(next.edges,[{from:'ref-1',to:'i'},{from:'ref-2',to:'m'}]);
 assert.deepEqual(planGraph(next).map(n=>n.assetIds),[['photo']]);
 assert.equal(finalDirectorText('plain text {incomplete'),'plain text {incomplete');
});

test('video reference uses four frames for analysis and a staged MP4 for a single generation POST',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'muse-refs-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const source=join(dir,'source.mp4');
 try{
  execFileSync('ffprobe',['-version']);
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=s=64x48:r=24:d=2','-threads','1','-c:v','libx264',source]);
 }catch{return t.skip('FFmpeg with libx264 and FFprobe required');}
 const clip=await saveMedia(dir,await readFile(source),'clip.mp4','video');
 const frame=await saveMedia(dir,execFileSync('ffmpeg',['-v','error','-i',source,'-frames:v','1','-f','image2pipe','-vcodec','mjpeg','pipe:1']),'photo.jpg');
 const content=await directorContent(dir,[frame,clip],[{id:'i'},{id:'v'}],'direction');
 assert.equal(content.filter(c=>c.image_url?.url.startsWith('data:image/jpeg;base64,')).length,5);
 assert.ok(content.some(c=>c.text?.includes('四帧')));
 const requests=[],assets='/v1/seedance/assets';
 const upstream=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  requests.push({method:req.method,path:req.url,body:Buffer.concat(chunks)});
  const result=req.url===assets?{data:{id:'clip1',status:'active',reference:'asset://clip1'}}:
   req.url===SEED_TASKS?{id:'task1'}:req.url===SEED_TASKS+'/task1'?{status:'failed',error:{message:'fixture failed'}}:{};
  res.end(JSON.stringify(result));
 });
 upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
 const store=openStore(dir);
 const worker=createWorker(store,{mediaDir:dir,baseUrl:'http://127.0.0.1:'+upstream.address().port,apiKey:'fixture-key',timeout:3000,pollInterval:10,pollDeadline:2000,concurrency:1});
 t.after(async()=>{worker.stop();upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve));store.db.close();});
 const u=store.createUser('owner','hash','member',100);
 const p=store.get('SELECT id FROM projects WHERE user_id=?',u.id);
 for(const a of [frame,clip])store.run('INSERT INTO assets(id,user_id,project_id,name,mime,bytes,sha256,path,created_at) VALUES(?,?,?,?,?,?,?,?,?)',a.id,u.id,p.id,a.name,a.mime,a.bytes,a.sha256,a.path,new Date().toISOString());
 const [job]=store.enqueue(u.id,[{kind:'video',model:SEEDANCE,projectId:p.id,prompt:'moving',cost:80,params:{assetIds:[frame.id,clip.id],duration:5,ratio:'16:9',resolution:'480p'}}],'key','hash');
 worker.pump();
 for(let i=0;i<300&&worker.active.size;i++)await delay(20);
 const result=store.get('SELECT * FROM jobs WHERE id=?',job.id);
 assert.equal(result.status,'failed');assert.equal(result.error,'fixture failed');
 assert.equal(JSON.parse(result.params).stagedClip,undefined);
 assert.equal(store.user(u.id).held,0);
 assert.deepEqual(requests.map(r=>[r.method,r.path]),[['POST',assets],['POST',SEED_TASKS],['GET',SEED_TASKS+'/task1'],['DELETE',assets+'/clip1']]);
 assert.ok(requests[0].body.includes(await readFile(source)));
 const submitted=JSON.parse(requests[1].body);
 assert.equal(submitted.resolution,'480p');
 assert.equal(submitted.content[1].role,'reference_image');
 assert.match(submitted.content[1].image_url.url,/^data:image\/jpeg;base64,/);
 assert.deepEqual(submitted.content[2],{type:'video_url',role:'reference_video',video_url:{url:'asset://clip1'}});
});
