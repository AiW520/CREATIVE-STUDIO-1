import {createHash} from 'node:crypto';
import {modelCapabilities} from './model-capabilities.mjs';
import {check} from './db.mjs';

const types=new Set('prompt asset image output video character scene prop shot script style world note review timeline export group costume reference text audio file dialogue storyboard expression portrait biography camera'.split(' '));
export const generation=n=>n.type==='image'||n.type==='video';
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const token=x=>typeof x==='string'&&/^[\w-]{1,80}$/.test(x);
const text=(x,max)=>typeof x==='string'?x.slice(0,max):'';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function checkUnsupported(params){
 check(!['first_frame','last_frame','firstFrame','lastFrame','image[]','seed','negative_prompt','negativePrompt','referenceWeight'].some(k=>params[k]!=null)&&
  (params.n===undefined||params.n===1),400,'当前渠道不支持此独立控制参数，每次只生成一个结果');
}
export function validateGraph(doc,imageCap){
 check(object(doc)&&Array.isArray(doc.nodes)&&Array.isArray(doc.edges)&&doc.nodes.length<=240&&doc.edges.length<=600,400,'画布最多 240 个节点、600 条连线');
 const ids=new Set();
 const nodes=doc.nodes.map(n=>{
  check(object(n)&&token(n.id)&&!ids.has(n.id)&&types.has(n.type),400,'节点 ID 或类型无效');ids.add(n.id);
  check(Number.isFinite(n.x)&&Number.isFinite(n.y)&&Math.abs(n.x)<=1e6&&Math.abs(n.y)<=1e6,400,'节点坐标无效');
  const out={id:n.id,type:n.type,x:n.x,y:n.y,text:text(n.text,6000),assetId:text(n.assetId,100)};
  if(n.title!==undefined)out.title=text(n.title,100);
  if(n.locked!==undefined)out.locked=n.locked===true;
  if(n.fields!==undefined){
   check(object(n.fields)&&Object.keys(n.fields).length<=40,400,'节点字段无效');
   out.fields=Object.fromEntries(Object.entries(n.fields).map(([k,v])=>{
    check(token(k)&&!['constructor','prototype','__proto__'].includes(k)&&typeof v==='string'&&v.length<=4000,400,'节点字段无效');return [k,v];
   }).sort(([a],[b])=>a.localeCompare(b)));
  }
  if(generation(n)){
   checkUnsupported(n);
   if(n.provider!==undefined){check(['muse','new-api'].includes(n.provider),400,'模型渠道无效');out.provider=n.provider;}
   for(const k of ['model','size','ratio','resolution'])if(n[k]!==undefined){check(typeof n[k]==='string'&&n[k].length<=80,400,'模型参数无效');out[k]=n[k];}
   if(n.duration!==undefined){check(Number.isInteger(n.duration)&&n.duration>0&&n.duration<=60,400,'时长无效');out.duration=n.duration;}
   const cap=n.model?modelCapabilities(n.model,'image'):imageCap;
   if(n.type==='image'&&n.provider!=='muse'&&n.size!==undefined&&cap)check(cap.sizes.some(s=>s.value===n.size),400,'画布图片尺寸不支持');
  }
  return out;
 });
 const seen=new Set(),byId=new Map(nodes.map(n=>[n.id,n]));
 const edges=doc.edges.map(e=>{
  check(object(e)&&ids.has(e.from)&&ids.has(e.to)&&e.from!==e.to,400,'连线无效');
  const a=byId.get(e.from),b=byId.get(e.to);
  check(!e.role||e.role==='reference',400,'暂不支持专用首尾帧接口，请改用普通参考图');
  check(!generation(a)||downstreamTypes.has(b.type)&&!(a.type==='video'&&b.type==='video'),400,'生成结果的连接目标无效');
  if(generation(b))check(!excludedInputs.has(a.type),400,'生成节点输入不兼容');
  const key=e.from+'>'+e.to;check(!seen.has(key),400,'不能重复连线');seen.add(key);return {from:e.from,to:e.to};
 });
 graphIndex({nodes,edges});
 return {nodes,edges};
}
export function graphIndex(doc){
 const byId=new Map(doc.nodes.map(n=>[n.id,n])),parents=new Map(doc.nodes.map(n=>[n.id,[]])),children=new Map(doc.nodes.map(n=>[n.id,[]]));
 for(const e of doc.edges){parents.get(e.to).push(e.from);children.get(e.from).push(e.to);}
 const degree=new Map([...parents].map(([k,v])=>[k,v.length]));
 const order=doc.nodes.filter(n=>degree.get(n.id)===0).map(n=>n.id);
 for(let i=0;i<order.length;i++)for(const child of children.get(order[i])){const count=degree.get(child)-1;degree.set(child,count);if(!count)order.push(child);}
 check(order.length===doc.nodes.length,400,'画布不能包含循环');
 return {byId,parents,children,order};
}
const downstreamTypes=new Set(['output','video','review']);
const excludedInputs=new Set(['output','review','timeline','export','group','audio','file']);
function ancestors(start,index){
 const visited=new Set(),inputs=[],deps=[];
 function visit(key){
  if(visited.has(key))return;visited.add(key);
  const node=index.byId.get(key);
  if(generation(node)){check(node.type==='image'&&start.type==='video',400,'生成节点只支持将静帧接入视频参考');deps.push(key);return;}
  check(!excludedInputs.has(node.type),400,'生成节点连接了不兼容的输入');
  for(const p of index.parents.get(key))visit(p);
  inputs.push(node);
 }
 for(const key of index.parents.get(start.id))visit(key);
 return {inputs,deps};
}
/** @param {Parameters<typeof graphIndex>[0]} doc @param {{nodeIds?:string[],downstream?:boolean}} options */
export function planGraph(doc,{nodeIds,downstream=false}={}){
 const index=graphIndex(doc);
 if(nodeIds!==undefined)check(Array.isArray(nodeIds)&&nodeIds.length>=1&&nodeIds.length<=240&&nodeIds.every(k=>index.byId.has(k)),400,'节点选择无效');
 const wanted=new Set(nodeIds??index.order);
 if(downstream){for(const id of wanted)for(const child of index.children.get(id))wanted.add(child);}
 return index.order.filter(id=>wanted.has(id)&&generation(index.byId.get(id))).map(id=>{
  const node=index.byId.get(id),{inputs,deps}=ancestors(node,index);
  const blocks=inputs.map(n=>{
   const primary=n.type==='shot'?(node.type==='video'?n.fields?.videoPrompt:n.fields?.stillPrompt):undefined;
   const skip=['stillPrompt','videoPrompt','order','duration','identity',...(node.type==='image'?['cameraMotion','dialogue','sound','environment']:[])];
   const fields=Object.entries(n.fields??{}).filter(([k])=>!skip.includes(k)).map(([k,v])=>v?k+' '+v:'').filter(Boolean);
   const value=[n.title,primary||n.text,...fields].filter(Boolean).join('\n');return n.type==='asset'||n.type==='reference'?'':value;
  }).filter(Boolean);
  const prompt=[...blocks,node.text].filter(Boolean).join('\n\n');
  const assetIds=[...new Set([...inputs,node].map(n=>n.assetId).filter(Boolean))];
  const fingerprint=hash({type:node.type,provider:node.provider,model:node.model,size:node.size,ratio:node.ratio,duration:node.duration,resolution:node.resolution,prompt,assetIds,deps});
  const unbound=inputs.filter(x=>x.type==='asset'&&!x.assetId).map(x=>x.title||x.id);
  const bindings=inputs.filter(n=>n.assetId||['character','scene','prop','costume','style','shot'].includes(n.type))
   .map(n=>({nodeId:n.id,type:n.type,version:hash({text:n.text,fields:n.fields,assetId:n.assetId}),assetId:n.assetId}));
  return {id,node,prompt,assetIds,deps,fingerprint,unbound,bindings};
 });
}
export function graphTools(doc,operations,validate){
 check(Array.isArray(operations)&&operations.length>0&&operations.length<=80,400,'工具操作应为 1–80 项');
 const next=structuredClone(doc);
 for(const op of operations){
  check(object(op),400,'工具请求无效');
  if(op.tool==='create_node'){
   check(object(op.node)&&!op.node.locked&&!(op.node.type==='review'&&op.node.assetId),400,'缺少节点或尝试代替用户审核');
   next.nodes.push(op.node);
  }
  else if(op.tool==='update_node'){
   const i=next.nodes.findIndex(n=>n.id===op.id);
   check(i>=0&&object(op.patch)&&!next.nodes[i].locked,400,'节点不存在、已锁定或修改无效');
   const n=next.nodes[i];
   check(!('locked' in op.patch)&&!(n.type==='review'&&'assetId' in op.patch),400,'导演无权代替用户锁定或审核');
   if('fields' in op.patch)check(object(op.patch.fields),400,'节点字段无效');
   next.nodes[i]={...n,...op.patch,...(op.patch.fields?{fields:{...n.fields,...op.patch.fields}}:{}),id:n.id,type:n.type};
  }else if(op.tool==='connect_nodes'){
   const from=next.nodes.find(n=>n.id===op.from),to=next.nodes.find(n=>n.id===op.to);
   check(from&&to&&!to.locked&&(!generation(from)||downstreamTypes.has(to.type)),400,'不能连接到该节点');
   next.edges.push({from:op.from,to:op.to});
  }else check(false,400,'不允许该工具');
 }
 return validate(next);
}
