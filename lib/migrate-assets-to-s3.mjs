// Run with the writer stopped. Both directions retain the source and verify every byte.
import {readFile,writeFile,access,mkdir,link,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {check,STUDIO_SCHEMA} from './db.mjs';
import {createObjectStorage} from './object-storage.mjs';
import {createHash,randomUUID} from 'node:crypto';

function verify(a,bytes){
 check(bytes.length===a.bytes&&createHash('sha256').update(bytes).digest('hex')===a.sha256,409,'素材校验失败 '+a.id);
}
async function readRemote(storage,key,a){
 const {body,size}=await storage.get(key);
 if(size!==a.bytes){body.destroy();throw Error('桶内素材长度不匹配 '+a.id);}
 const bytes=Buffer.from(await body.transformToByteArray());
 verify(a,bytes);
 return bytes;
}

export async function migrate(db,dir,storage,mode){
 check(storage&&['--to-s3','--to-local','--verify'].includes(mode),400,'启用 S3 后指定 --to-s3、--verify 或 --to-local');
 const list=db.prepare('SELECT id,path,bytes,sha256,mime FROM assets ORDER BY id');
 const idle=()=>check(!db.prepare("SELECT 1 FROM jobs WHERE status IN ('queued','running') LIMIT 1").get(),409,'请先排空任务');
 idle();
 const assets=list.all(),changed=[];
 if(mode==='--to-local')await mkdir(dir,{recursive:true,mode:0o700});
 for(const a of assets){
  const remote=a.path.startsWith('assets/'),file=remote?a.path.slice(7):a.path;
  check(/^[\w-]+\.[a-z0-9]+$/i.test(file),400,'素材文件名无效');
  const local=join(dir,file),key='assets/'+file;
  if(mode==='--verify')check(remote,409,'仍有未迁移素材 '+a.id);
  if(remote){
   const bytes=await readRemote(storage,key,a);
   if(mode!=='--to-local')continue;
   const tmp=local+'.'+randomUUID()+'.tmp';
   try{
    await writeFile(tmp,bytes,{mode:0o600,flag:'wx'});
    await link(tmp,local).catch(e=>{if(e.code!=='EEXIST')throw e;});
   }finally{await unlink(tmp).catch(()=>{});}
   verify(a,await readFile(local));
  }else{
   const bytes=await readFile(local);
   verify(a,bytes);
   if(mode!=='--to-s3')continue;
   // A previous interrupted run may already have uploaded this key.
   try{await storage.put(key,bytes,a.mime);}catch(e){if(e.status!==412)throw e;}
   await readRemote(storage,key,a);
  }
  changed.push([remote?file:key,a.id,a.path]);
 }
 db.exec('BEGIN IMMEDIATE');
 try{
  idle();
  check(JSON.stringify(list.all())===JSON.stringify(assets),409,'迁移期间资产发生变化，请重试');
  const update=db.prepare('UPDATE assets SET path=? WHERE id=? AND path=?');
  for(const row of changed)check(update.run(...row).changes===1,409,'素材记录已变化');
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
 return {mode,total:assets.length,bytes:assets.reduce((s,a)=>s+a.bytes,0),changed:changed.length,sourceRetained:true};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const dir=process.env.MUSE_DATA_DIR||'./data',file=join(dir,'muse.sqlite');
 await access(file);
 const storage=await createObjectStorage();
 const db=new DatabaseSync(file);
 try{
  check(db.prepare('PRAGMA user_version').get().user_version===STUDIO_SCHEMA,409,'请先检查数据库版本');
  console.log(JSON.stringify(await migrate(db,join(dir,'assets'),storage,process.argv[2])));
 }finally{db.close();storage?.close();}
}
