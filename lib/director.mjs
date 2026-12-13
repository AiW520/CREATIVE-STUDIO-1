import {withAttachments,referenceAssets} from './studio-references.mjs';
import {AppError,check,id,now} from './db.mjs';
import {graphTools,validateGraph} from './studio-graph.mjs';
import {digest} from './studio-runs.mjs';
import {modelCapabilities} from './model-capabilities.mjs';

export function directorContext(doc,selected){
 const nodes=[],edges=[],included=new Set();
 const ordered=doc.nodes.slice().sort((a,b)=>Number(selected.has(b.id))-Number(selected.has(a.id)));
 let budget=15000;
 for(const n of ordered){
  const focused=selected.has(n.id);
  const item={...n,text:n.text.slice(0,focused?2400:240),fields:Object.fromEntries(
   Object.entries(n.fields??{}).slice(0,18).map(([k,v])=>[k,v.slice(0,focused?320:80)]))};
  const length=JSON.stringify(item).length;
  if(length>budget)continue;
  nodes.push(item);included.add(n.id);budget-=length+1;
 }
 for(const edge of doc.edges){
  if(included.has(edge.from)&&included.has(edge.to)&&edges.length<100)edges.push(edge);
 }
 return {selected:[...selected],nodes,edges,total:doc.nodes.length};
}

const localTypes={角色:'character',场景:'scene',提示词:'prompt',镜头:'shot',分镜:'shot',剧本:'script',图片:'image',视频:'video',备注:'note'};
export function localDirector(doc,selected,instruction){
 const operations=[];
 const node=(type,title,text='',col=0,row=0)=>{
  const x=48+col*310,y=Math.max(48,...doc.nodes.map(n=>n.y+320))+row*260;
  const value={type,title,text,x,y,id:id()};
  operations.push({tool:'create_node',node:value});
  return value;
 };
 const link=(from,to)=>operations.push({tool:'connect_nodes',from:from.id,to:to.id});
 const parts=instruction.match(/^(?:请)?(?:帮我)?(?:创建|新建|添加|加)(?:一个|一张|个)?(角色|场景|提示词|镜头|分镜|剧本|图片|视频|备注)(?:节点)?(?:[：: ]+([\s\S]+))?$/);
 const edit=instruction.match(/^(?:把)?(?:选中的?)?(?:节点)?(标题|内容|文字)(?:改为|改成|设为)[：: ]*(.+)$/s);
 let summary;
 if(parts){
  const [,label,text='']=parts;
  node(localTypes[label],label,text);
  summary='添加'+label+'节点。';
 }else if(/^(?:创建|新建|添加)(?:一个)?(?:提示词并连接图片生成|图像工作流|图片工作流|文生图工作流)(?:[：: ]|$)/.test(instruction)){
  const prompt=node('prompt','提示词',instruction.replace(/^[^：: ]+[：: ]?/,''));
  const image=node('image','生成图片','',1);
  link(prompt,image);link(image,node('output','结果预览','',2));
  summary='搭建提示词、图片生成和结果预览。运行前可修改提示词。';
 }else if(instruction==='添加参考素材'){
  summary='将素材添加到画布。可选中生成节点后连接参考素材。';
 }else if(instruction==='创建三个分镜'){
  for(let i=0;i<3;i++)node('shot','镜头 0'+(i+1),'',i).fields={order:String(i+1),duration:'5'};
  summary='添加三个分镜，每镜 5 秒。';
 }else if(edit&&selected.length){
  for(const key of selected)operations.push({tool:'update_node',id:key,patch:{[edit[1]==='标题'?'title':'text']:edit[2]}});
  summary='修改选中节点的'+edit[1]+'。';
 }else if(instruction==='连接选中节点'&&selected.length===2){
  operations.push({tool:'connect_nodes',from:selected[0],to:selected[1]});
  summary='按选择顺序连接两个节点。';
 }else if(/^(?:列出节点|画布上有什么[？?]?)$/.test(instruction)){
  summary='当前有 '+doc.nodes.length+' 个节点、'+doc.edges.length+' 条连线。'+doc.nodes.slice(0,12).map(n=>n.title||n.type).join('、');
 }else summary='本地模式只识别固定指令。试试「创建角色：小舟」「创建图片工作流」「创建三个分镜」「列出节点」，或选中节点后输入「内容改为雨夜」。自由对话需要连接导演模型。';
 return {summary,operations};
}

// Some vision relays prefix the final JSON with diagnostic text. Never evaluate it.
export function finalDirectorText(text){
 const stripped=text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
 if(stripped.startsWith('{')||stripped.startsWith('['))return stripped;
 const start=stripped.indexOf('{');
 if(start<0)return text;
 try{
  const parsed=JSON.parse(stripped.slice(start));
  if(Array.isArray(parsed?.operations)&&typeof parsed.summary==='string')return JSON.stringify(parsed);
 }catch{}
 return text;
}

// Runs inside the terminal job transaction. Validation errors leave the entire graph unchanged.
export function settleAgent(store,config,job,text,plan=[]){
 store.settle(job.id,'succeeded',null,()=>{
  const params=JSON.parse(job.params),result={text:text.slice(0,24000),plan};
  if(!params.director||params.autoApply!==true)return result;
  if(params.attachments)result.text=finalDirectorText(result.text);
  let ops,next,c,targets;
  try{
   const raw=result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
   if(!raw.startsWith('{')&&!raw.startsWith('[')&&!params.attachments)return {...result,execution:{state:'reply'}};
   const parsed=raw.startsWith('{')||raw.startsWith('[')?JSON.parse(raw):{summary:raw,operations:[]};
   ops=Array.isArray(parsed)?parsed:parsed.operations;
   check(Array.isArray(ops),400,'导演回复缺少操作列表');
   if(!ops.length&&!params.attachments)return {...result,execution:{state:'reply'}};
   c=store.owned('canvases',job.user_id,params.canvasId);
   check(c.project_id===job.project_id&&!store.owned('projects',job.user_id,c.project_id).archived&&!store.user(job.user_id)?.disabled,403,'项目或账号不可编辑');
   check(c.version===params.canvasVersion,409,'画布版本已变化，请基于当前版本重新发出指令');
   const original=JSON.parse(c.document),existing=new Map(original.nodes.map(n=>[n.id,n]));
   let trusted=new Set();
   if(params.attachments){
    referenceAssets(store,job.user_id,c.project_id,params.assetIds);
    const combined=withAttachments(original,params,{...parsed,operations:ops});
    ops=combined.operations;trusted=combined.trusted;
    result.text=JSON.stringify({summary:parsed.summary,operations:ops});
    if(!ops.length)return {...result,execution:{state:'reply'}};
   }
   next=graphTools(original,ops,doc=>validateGraph(doc,modelCapabilities(config.imageModel,'image')));
   for(const n of next.nodes.filter(n=>n.assetId&&existing.get(n.id)?.assetId!==n.assetId)){
    const asset=store.owned('assets',job.user_id,n.assetId);
    check(asset.project_id===c.project_id&&!asset.deleted,400,'素材不可用');
   }
   const needsReview=ops.some(op=>{
    if(trusted.has(op))return false;
    if(op.tool==='create_node')return op.node.assetId||op.node.type==='group';
    if(op.tool==='update_node'&&'assetId' in op.patch)return true;
    const target=existing.get(op.tool==='update_node'?op.id:op.to);
    if(!target)return false;
    if(!params.selected.includes(target.id)||target.type==='group')return true;
    if(op.tool==='connect_nodes')return false;
    return 'assetId' in op.patch||Object.entries({...op.patch,...op.patch.fields}).some(([,v])=>v==null||typeof v==='string'&&!v.trim());
   });
   if(needsReview)return {...result,execution:{state:'review',message:'涉及未选中节点、分组、素材绑定或清空内容，请预览确认。'}};
   targets=[...new Set(ops.map(op=>op.tool==='create_node'?op.node.id:op.tool==='update_node'?op.id:op.to))];
  }catch(e){
   return {...result,execution:{state:e.status===409?'conflict':'invalid',message:e instanceof AppError?e.message:'导演返回的操作格式无效'}};
  }
  const saved=store.run('UPDATE canvases SET document=?,version=version+1,updated_at=? WHERE id=? AND version=?',JSON.stringify(next),now(),c.id,c.version);
  check(saved.changes===1,409,'画布版本冲突');
  store.run('INSERT INTO canvas_tool_audit VALUES(?,?,?,?,?,?,?)',id(),job.user_id,c.id,c.version,JSON.stringify(ops.map(x=>x.tool)),digest(next),now());
  return {...result,execution:{state:'applied',version:c.version+1,targets,count:ops.length}};
 });
}
