import {randomUUID} from 'node:crypto';
import {check,AppError} from './db.mjs';

export async function createObjectStorage(env=process.env){
 const driver=env.MUSE_STORAGE_DRIVER||'local';
 check(['local','s3'].includes(driver),500,'MUSE_STORAGE_DRIVER 必须是 local 或 s3');
 if(driver==='local')return null;
 const required=['MUSE_S3_BUCKET','MUSE_S3_ACCESS_KEY_ID','MUSE_S3_SECRET_ACCESS_KEY','MUSE_S3_REGION'];
 const missing=required.filter(k=>!env[k]?.trim());
 check(!missing.length,500,'对象存储缺少配置 '+missing.join('、'));
 if(env.MUSE_S3_ENDPOINT){
  const u=new URL(env.MUSE_S3_ENDPOINT);
  check((u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))&&!u.username&&!u.password&&!u.search&&!u.hash,500,'S3 远端请使用 HTTPS，本机可使用 HTTP');
 }
 check([undefined,'true','false'].includes(env.MUSE_S3_FORCE_PATH_STYLE),500,'S3 路径模式配置错误');
 const {S3Client,GetObjectCommand,HeadObjectCommand,DeleteObjectCommand,PutObjectCommand}=await import('@aws-sdk/client-s3');
 const client=new S3Client({region:env.MUSE_S3_REGION,endpoint:env.MUSE_S3_ENDPOINT||undefined,
  forcePathStyle:env.MUSE_S3_FORCE_PATH_STYLE!=='false',credentials:{accessKeyId:env.MUSE_S3_ACCESS_KEY_ID,secretAccessKey:env.MUSE_S3_SECRET_ACCESS_KEY},
  requestHandler:{connectionTimeout:5000,requestTimeout:120000},maxAttempts:3});
 const params=Key=>({Bucket:env.MUSE_S3_BUCKET,Key});
 /** @template T
  * @param {()=>Promise<T>} operation */
 async function send(operation){
  try{return await operation();}
  catch(e){
   const status=e.$metadata?.httpStatusCode;
   if(status===412)throw new AppError(412,'同名对象已存在');
   throw new AppError(503,'素材存储暂不可用，请检查存储桶与访问权限');
  }
 }
 return {
  async put(key,body,mime){
   await send(()=>client.send(new PutObjectCommand({...params(key),Body:body,ContentType:mime,IfNoneMatch:'*',CacheControl:'private, no-store'})));
  },
  async get(key,range=undefined){
   const r=await send(()=>client.send(new GetObjectCommand({...params(key),Range:range})));
   return {body:r.Body,size:r.ContentLength,range:r.ContentRange};
  },
  async head(key){return send(()=>client.send(new HeadObjectCommand(params(key))));},
  async remove(key){await send(()=>client.send(new DeleteObjectCommand(params(key))));},
  close(){client.destroy();}
 };
}

// Verify the exact permissions needed by uploads, playback and failed-job cleanup.
// Use a unique key so the probe never removes an existing asset.
export async function verifyStorage(storage,existing){
 const key='assets/probe-'+randomUUID(),payload=Buffer.from(randomUUID());
 if(existing)check((await storage.head(existing.path)).ContentLength===existing.bytes,503,'历史素材读取失败');
 await storage.put(key,payload,'application/octet-stream');
 try{
  const {body}=await storage.get(key);
  check(payload.equals(Buffer.from(await body.transformToByteArray())),503,'对象存储回读校验失败');
 }finally{await storage.remove(key);}
}
