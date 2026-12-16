import {basename} from 'node:path';
import {check} from './db.mjs';
import {loadMedia,withLocalMedia} from './media.mjs';
import {videoDuration} from './studio-references.mjs';

export const SEEDANCE='doubao-seedance-2-5-260628';
export const SEED_TASKS='/api/v3/contents/generations/tasks';
const ASSETS='/v1/seedance/assets';
const safeID=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,150}$/.test(id);

// The gateway approves MP4 references asynchronously. Only the generation POST is billable.
export async function stageClip(dir,clip,request,remember,wait,stopped,objectStorage=null){
 await withLocalMedia(dir,clip,objectStorage,path=>videoDuration(path));
 const form=new FormData();
 form.set('file',new Blob([await loadMedia(dir,clip,objectStorage)],{type:clip.mime}),basename(clip.path));
 let {data}=await request(ASSETS,{method:'POST',body:form});
 check(safeID(data?.id),502,'视频素材上传未返回编号');
 const id=data.id;
 remember(id);
 for(let n=0;n<60&&data?.status==='pending';n++){
  await wait(5000);
  check(!stopped(),503,'已停止审核查询');
  data=(await request(ASSETS+'/'+id)).data;
 }
 check(data?.id===id&&data.status==='active'&&data.reference==='asset://'+id,400,
  data?.status==='pending'?'视频素材审核超时，未提交生成':'视频素材审核未通过，未提交生成');
 return data.reference;
}

export async function removeStagedClip(id,request){
 check(safeID(id),400,'上传记录无效');
 await request(ASSETS+'/'+id,{method:'DELETE'});
}
