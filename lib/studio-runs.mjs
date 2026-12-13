import {SEEDANCE} from './seedance.mjs';
import {createHash} from 'node:crypto';
import {check} from './db.mjs';
import {planGraph} from './studio-graph.mjs';

export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const runKey=(uid,canvasId,key)=>digest([uid,canvasId,key]).slice(0,32);
export function canvasJobs(store,c){
 return store.all("SELECT * FROM jobs WHERE user_id=? AND project_id=? AND json_extract(params,'$.canvasId')=? ORDER BY rowid DESC",c.user_id,c.project_id,c.id);
}
export function canvasStaleIds(doc,rows){
 let items;try{items=planGraph(doc);}catch{return [];}
 const latest=new Map();
 for(const j of rows){
  if(j.status!=='succeeded')continue;
  const p=JSON.parse(j.params);
  if(p.nodeId&&!latest.has(p.nodeId))latest.set(p.nodeId,p);
 }
 const current=new Set(),stale=[];
 for(const item of items){
  const p=latest.get(item.id);
  if(p?.sourceFingerprint===item.fingerprint&&item.deps.every(d=>{
   const upstream=rows.find(j=>j.status==='succeeded'&&JSON.parse(j.params).nodeId===d);
   return current.has(d)&&p.generatedRefs?.includes(JSON.parse(upstream.result)?.assetIds?.[0]);
  }))current.add(item.id);
  else if(p?.sourceFingerprint)stale.push(item.id);
 }
 return stale;
}
function freshAsset(store,c,job){
 return job&&store.get("SELECT * FROM assets WHERE job_id=? AND user_id=? AND project_id=? AND deleted=0 ORDER BY rowid LIMIT 1",job.id,c.user_id,c.project_id);
}
export function canvasPlan(store,c,doc,options,jobInput){
 const rows=canvasJobs(store,c);
 const all=new Map(planGraph(doc).map(x=>[x.id,x]));
 const selected=planGraph(doc,options);
 check(selected.length>0&&selected.length<=24,400,'一次可运行 1–24 个生成节点');
 const chosen=new Map(selected.map(x=>[x.id,x])),found=new Map(),hashes=new Map();
 function fingerprint(item,input){
  return digest([item.fingerprint,input.model,input.params,item.deps.map(d=>hashes.get(d))]);
 }
 const inputs=[],cached=[];
 for(const [id,item] of all){
  const {node,assetIds,deps}=item;
  if(!chosen.has(id)&&!selected.some(s=>s.deps.includes(id)))continue;
  check(!item.unbound.length,400,'参考图尚未绑定 '+item.unbound.join('、'));
  const input=jobInput(c.user_id,{kind:node.type,projectId:c.project_id,prompt:item.prompt,size:node.size,ratio:node.ratio,duration:node.duration,resolution:node.resolution,provider:node.provider,model:node.model,assetIds});
  if(deps.length)check(input.kind==='video'&&assetIds.length+deps.length<=(input.params.provider==='muse'?input.params.referenceLimit:[SEEDANCE,'MiniMax-H3'].includes(input.model)?4:0),400,'视频模型不支持当前参考素材数量');
  for(const aid of assetIds){
   const asset=store.owned('assets',c.user_id,aid);check(!asset.deleted&&asset.project_id===c.project_id&&(asset.mime.startsWith('image/')||input.kind==='video'&&asset.mime==='video/mp4'),400,'参考素材必须来自当前项目并符合节点类型');
  }
  const fp=fingerprint(item,input);hashes.set(id,fp);
  const pending=rows.some(j=>['queued','running','uncertain'].includes(j.status)&&JSON.parse(j.params).nodeId===id);
  check(!chosen.has(id)||!pending,409,'该节点仍有未结束任务，请先处理或核对');
  const old=rows.find(j=>{
   if(j.status!=='succeeded')return false;const p=JSON.parse(j.params);
   const dependencyAssets=deps.map(d=>found.get(d)?.assetId);
   return p.nodeId===id&&p.fingerprint===fp&&JSON.stringify(p.generatedRefs??[])===JSON.stringify(dependencyAssets);
  });
  const asset=freshAsset(store,c,old);
  const rerunDependency=deps.some(d=>found.get(d)?.waiting);
  if(asset&&(!chosen.has(id)||!options.force&&!rerunDependency||node.locked)){
   found.set(id,{assetId:asset.id});
   if(chosen.has(id))cached.push(id);
   continue;
  }
  if(!chosen.has(id))continue;
  check(!node.locked,409,'锁定节点没有当前版本的可用结果，请先解除锁定');
  const upstream=deps.map(d=>found.get(d));check(upstream.every(Boolean),409,'请先生成上游静帧，或一并选择上游图片节点');
  const generatedRefs=upstream.filter(x=>x.assetId).map(x=>x.assetId);
  const waiting=deps.filter((_,i)=>upstream[i].waiting);
  input.params={...input.params,canvasId:c.id,nodeId:id,fingerprint:fp,sourceFingerprint:item.fingerprint,bindings:item.bindings,canvasVersion:c.version,...(generatedRefs.length?{generatedRefs}:{}),...(waiting.length?{waiting}:{})};
  found.set(id,{waiting:true});inputs.push(input);
 }
 return {inputs,cached,nodes:inputs.map(x=>x.params.nodeId),cost:inputs.reduce((x,j)=>x+j.cost,0)};
}
