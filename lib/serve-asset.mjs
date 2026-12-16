import {stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {join,extname} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {check} from './db.mjs';

export function byteRange(value,size){
 if(value===undefined)return {start:0,end:size-1};
 const match=/^bytes=(\d*)-(\d*)$/.exec(value);
 if(!match||!(match[1]||match[2]))return null;
 const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
 const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
 return start<=end&&start<size?{start,end}:null;
}

export async function serveAsset(req,res,a,download,{mediaDir,objectStorage}){
 check(!a.deleted,404,'资产已移入回收站');
 const remote=a.path.startsWith('assets/'),size=a.bytes;
 check(!remote||objectStorage,503,'对象存储未配置');
 const partial=req.headers.range!==undefined,range=byteRange(req.headers.range,size);
 if(!range){
  res.writeHead(416,{'content-range':'bytes */'+size,'cache-control':'no-store'});
  return res.end();
 }
 const {start,end}=range,length=end-start+1,expected='bytes '+start+'-'+end+'/'+size;
 const headers={'content-type':a.mime,'content-length':length,'accept-ranges':'bytes','cache-control':'private, no-store',
  'content-disposition':(download?'attachment':'inline')+'; filename="'+a.id+extname(a.path)+'"',
  ...(partial?{'content-range':expected}:{})};
 let stream;
 if(remote){
  if(req.method==='HEAD')check((await objectStorage.head(a.path)).ContentLength===size,503,'存储文件长度不匹配');
  else{
   const result=await objectStorage.get(a.path,partial?'bytes='+start+'-'+end:undefined);
   stream=result.body;
   if(result.size!==length||partial&&result.range!==expected){
    stream.destroy();
    check(false,503,'存储返回范围不匹配');
   }
  }
 }else{
  const path=join(mediaDir,a.path);
  check((await stat(path)).size===size,503,'本地文件长度不匹配');
  if(req.method!=='HEAD')stream=createReadStream(path,range);
 }
 if(res.destroyed){stream?.destroy();return;}
 res.writeHead(partial?206:200,headers);
 if(!stream)return res.end();
 await pipeline(stream,res);
}
