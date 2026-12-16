import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,rm,readFile,unlink,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {migrate} from '../lib/migrate-assets-to-s3.mjs';
import {byteRange} from '../lib/serve-asset.mjs';
import {createObjectStorage,verifyStorage} from '../lib/object-storage.mjs';
import {loadMedia,saveMedia,discardMedia,withLocalMedia} from '../lib/media.mjs';

function bucket(){
 const objects=new Map();
 return {objects,async put(key,bytes){
  if(objects.has(key))throw Object.assign(Error('exists'),{status:412});
  objects.set(key,Buffer.from(bytes));
 },async get(key){
  const bytes=objects.get(key);
  return {size:bytes.length,body:{transformToByteArray:async()=>bytes,destroy(){}}};
 },async remove(key){objects.delete(key);}};
}

test('bucket configuration must be complete, local is the default',async()=>{
 assert.equal(await createObjectStorage({}),null);
 await assert.rejects(createObjectStorage({MUSE_STORAGE_DRIVER:'s3'}),/MUSE_S3_BUCKET/);
 await assert.rejects(createObjectStorage({MUSE_STORAGE_DRIVER:'other'}));
});
test('media byte ranges cover suffix, open, truncated and invalid requests',()=>{
 for(const [range,start,end] of [['bytes=1-2',1,2],['bytes=-2',6,7],['bytes=6-',6,7],['bytes=2-10',2,7],[undefined,0,7]])
  assert.deepEqual(byteRange(range,8),{start,end});
 for(const r of ['bytes=-0','bytes=8-','bytes=-','bytes=1-0','bytes=0-1,3-4'])assert.equal(byteRange(r,8),null);
});
test('migration includes trash, rejects corruption atomically, retries and restores new files',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'muse-test-')),db=new DatabaseSync(':memory:'),s3=bucket();
 t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
 db.exec('CREATE TABLE jobs(status TEXT); CREATE TABLE assets(id TEXT PRIMARY KEY,path TEXT,bytes INTEGER,sha256 TEXT,mime TEXT,deleted INTEGER)');
 const insert=(id,path,b,deleted=0)=>db.prepare('INSERT INTO assets VALUES (?,?,?,?,?,?)').run(id,path,b.length,createHash('sha256').update(b).digest('hex'),'image/png',deleted);
 for(const id of ['a','b']){
  const buf=Buffer.from(id);await writeFile(join(dir,id+'.png'),buf);insert(id,id+'.png',buf,Number(id==='b'));
 }
 const run=mode=>migrate(db,dir,s3,mode);
 db.exec("INSERT INTO jobs VALUES ('running')");
 await assert.rejects(run('--to-s3'),/排空/);
 db.exec('DELETE FROM jobs');
 s3.objects.set('assets/b.png',Buffer.from('x'));
 await assert.rejects(run('--to-s3'),/校验/);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM assets WHERE path LIKE 'assets/%'").get().n,0);
 assert.equal(s3.objects.get('assets/b.png').toString(),'x');
 s3.objects.delete('assets/b.png');
 assert.equal((await run('--to-s3')).changed,2);
 assert.equal((await run('--to-s3')).changed,0);
 assert.equal((await run('--verify')).total,2);
 await unlink(join(dir,'a.png'));
 const b=Buffer.from('c');insert('c','assets/c.png',b);await s3.put('assets/c.png',b);
 assert.equal((await run('--to-local')).changed,3);
 for(const id of ['a','b','c'])assert.equal(await readFile(join(dir,id+'.png'),'utf8'),id);
 assert.equal(s3.objects.size,3);
});
test('bucket media reads and temporary ffmpeg paths clean up on failure',async()=>{
 const storage=bucket(),bytes=Buffer.from('RIFF1234WAVEpayload');
 const asset=await saveMedia('',bytes,'sample','audio',storage);
 assert.equal(asset.mime,'audio/wav');
 assert.deepEqual(await loadMedia('',asset,storage),bytes);
 let file;
 await assert.rejects(withLocalMedia('',asset,storage,async path=>{
  file=path;assert.deepEqual(await readFile(path),bytes);throw Error('stopped');
 }),/stopped/);
 await assert.rejects(readFile(file),{code:'ENOENT'});
 await discardMedia('',[asset],storage);
 assert.equal(storage.objects.size,0);
});

test('startup validates bucket data and cleans only its own temporary object',async()=>{
 const s=bucket();
 const old={path:'assets/old.jpg',bytes:5};
 s.objects.set(old.path,Buffer.from('prior'));
 const head=async()=>({ContentLength:old.bytes});
 await verifyStorage({...s,head},old);
 await assert.rejects(verifyStorage({...s,head}, {...old,bytes:6}),/历史素材/);
 await assert.rejects(verifyStorage({...s,get:async()=>{throw Error('failed');}},null),/failed/);
 assert.deepEqual([...s.objects.keys()],[old.path]);
});
