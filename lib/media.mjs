import {mkdir,writeFile,rename,readFile,unlink,mkdtemp,rm} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {join,extname} from 'node:path';
import {tmpdir} from 'node:os';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import https from 'node:https';
import http from 'node:http';
import {check} from './db.mjs';
export const IMAGE_LIMIT=20*1024*1024;
export const VIDEO_LIMIT=150*1024*1024;
export const AUDIO_LIMIT=20*1024*1024;
export function mediaType(b){
 if(b.length>=24&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))){const w=b.readUInt32BE(16),h=b.readUInt32BE(20);check(w>0&&h>0&&w*h<=40_000_000,400,'图片尺寸超过限制');return {mime:'image/png',ext:'png'};}
 if(b.length>4&&b[0]===255&&b[1]===216&&b[b.length-2]===255&&b[b.length-1]===217)return {mime:'image/jpeg',ext:'jpg'};
 if(b.length>12&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return {mime:'image/webp',ext:'webp'};
 if(b.length>12&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WAVE')return {mime:'audio/wav',ext:'wav'};
 if(b.length>4&&b.toString('ascii',0,4)==='fLaC')return {mime:'audio/flac',ext:'flac'};
 if(b.length>4&&b.toString('ascii',0,4)==='OggS')return {mime:'audio/ogg',ext:'ogg'};
 if(b.length>3&&(b.toString('ascii',0,3)==='ID3'||b[0]===255&&(b[1]&0xe0)===0xe0))return {mime:'audio/mpeg',ext:'mp3'};
 if(b.length>12&&b.toString('ascii',4,8)==='ftyp')return {mime:'video/mp4',ext:'mp4'};
 throw Object.assign(new Error('只支持 PNG、JPEG、WebP、MP4、MP3、WAV、OGG 和 FLAC'),{status:400});
}
export function publicIP(address){
 if(isIP(address)===4){const [a,b]=address.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===168||b===0))||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19||b===51))||(a===203&&b===0));}
 // Only IPv6 global unicast. Reject local, mapped IPv4, multicast and documentation ranges.
 if(isIP(address)===6)return /^[23]/i.test(address)&&!address.toLowerCase().startsWith('2001:')&&!address.toLowerCase().startsWith('2002:');
 return false;
}
export async function download(url,{limit=IMAGE_LIMIT,headers={},trustedOrigin=null,allowPrivate=false,redirects=0}={}){
 const u=new URL(url);check(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password,400,'不支持的媒体地址');
 const trusted=trustedOrigin&&u.origin===trustedOrigin;
 const records=await lookup(u.hostname.replace(/^\[|\]$/g,''),{all:true});
 check(records.length>0&&(trusted&&allowPrivate||records.every(r=>publicIP(r.address))),400,'媒体地址不可指向内网');
 const chosen=records[0];
 return new Promise((resolve,reject)=>{
  const request=(u.protocol==='https:'?https:http).get(u,{headers:trusted?headers:{},lookup:(_host,options,cb)=>options.all?cb(null,[chosen]):cb(null,chosen.address,chosen.family)},response=>{
   if(response.statusCode>=300&&response.statusCode<400){response.resume();if(redirects>=3)return reject(new Error('媒体重定向过多'));try{resolve(download(new URL(response.headers.location,u).href,{limit,headers, trustedOrigin,allowPrivate,redirects:redirects+1}));}catch(e){reject(e);}return;}
   if(response.statusCode!==200){response.resume();return reject(new Error(`媒体下载失败 HTTP ${response.statusCode}`));}
   if(Number(response.headers['content-length'])>limit){response.destroy();return reject(new Error('媒体超过大小限制'));}
   const chunks=[];let size=0;
   response.on('data',chunk=>{size+=chunk.length;if(size>limit){response.destroy(new Error('媒体超过大小限制'));}else chunks.push(chunk);});
   response.on('error',reject);response.on('end',()=>resolve(Buffer.concat(chunks)));
  });
  const timer=setTimeout(()=>request.destroy(new Error('媒体下载超时')),120000);request.on('close',()=>clearTimeout(timer));request.on('error',reject);
 });
}
export async function saveMedia(dir,buffer,name,kind='image',objectStorage=null){
 const limit=kind==='video'?VIDEO_LIMIT:kind==='audio'?AUDIO_LIMIT:IMAGE_LIMIT;
 check(buffer.length>0&&buffer.length<=limit,400,'媒体大小不合法');
 const {mime,ext}=mediaType(buffer);check(mime.startsWith(kind+'/'),400,'返回的媒体类型不符合任务');
 const aid=randomUUID(),file=aid+'.'+ext;
 if(objectStorage)await objectStorage.put('assets/'+file,buffer,mime);
 else{await mkdir(dir,{recursive:true,mode:0o700});const temporary=join(dir,file+'.tmp');await writeFile(temporary,buffer,{mode:0o600});await rename(temporary,join(dir,file));}
 return {id:aid,name:(name||'未命名作品').slice(0,100),mime,bytes:buffer.length,sha256:createHash('sha256').update(buffer).digest('hex'),path:objectStorage?'assets/'+file:file};
}
export async function discardMedia(dir,assets,objectStorage=null){for(const a of assets){if(objectStorage&&a.path.startsWith('assets/'))await objectStorage.remove(a.path).catch(()=>{});else await unlink(join(dir,a.path)).catch(()=>{});}}
export async function loadMedia(dir,a,objectStorage=null){if(!objectStorage||!a.path.startsWith('assets/'))return readFile(join(dir,a.path));const result=await objectStorage.get(a.path);return Buffer.from(await result.body.transformToByteArray());}
export async function withLocalMedia(dir,a,objectStorage,action){
 if(!objectStorage)return action(join(dir,a.path));
 const temp=await mkdtemp(join(tmpdir(),'muse-asset-'));
 try{const path=join(temp,a.id+extname(a.path));await writeFile(path,await loadMedia(dir,a,objectStorage),{mode:0o600});return await action(path);}
 finally{await rm(temp,{recursive:true,force:true});}
}
