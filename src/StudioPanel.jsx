import React,{useEffect,useRef,useState} from 'react';
import {Elapsed} from "./CanvasOutput.jsx";
import {Check,ChevronRight,LoaderCircle,Play,RotateCcw,Paperclip,X,ArrowUp,ArrowUpRight,BookOpen,Clapperboard,Download,FileJson,Film,Layers3,List,Lock,LockOpen,MapPin,MoveDown,MoveUp,Sparkles,Table2} from 'lucide-react';
import {templates,templateAvailability,skillDocument} from '../lib/templates.mjs';
import './studio-panel.css';

export {templates,templateAvailability};
const statusLabels={queued:'排队中',running:'处理中',succeeded:'已完成',failed:'失败',uncertain:'待核对',cancelled:'已取消'};
/** @type {[string,string,import('lucide-react').LucideIcon][]} */
const tabs=[['director','导演',Sparkles],['bible','设定',BookOpen],['shots','分镜',Clapperboard],['timeline','时间线',Film],['templates','模板',Layers3]];
const libraryTypes={world:'世界观',script:'剧本',style:'美术风格',character:'角色',scene:'场景',prop:'道具',costume:'服装',reference:'参考图'};
const libraryFields={
 world:[['theme','主题'],['relations','人物关系'],['continuity','连续性规则']],
 script:[['acts','幕与场次'],['dialogue','台词与旁白']],
 style:[['palette','色彩规范'],['camera','摄影规范'],['materials','材质'],['avoid','避免出现的元素']],
 character:[['age','年龄'],['body','体型'],['face','脸型'],['skin','肤色'],['eyes','眼睛'],['hair','发型'],['costume','服装与配饰'],['identityTraits','固定识别特征'],['avoid','禁止出现的特征']],
 scene:[['layout','空间布局'],['time','时段'],['weather','天气'],['light','光照'],['palette','色彩氛围'],['elements','背景与建筑元素']],
 prop:[['material','材质'],['size','尺寸'],['details','外观细节']],
 costume:[['material','材质'],['palette','色彩'],['details','版型与配饰']],
};
const shotFields=[
 ['order','镜头编号','number'],['sceneLabel','场次'],['script','剧本片段','textarea'],['duration','目标秒数','number'],
 ['shotSize','景别'],['angle','机位'],['composition','构图'],['cameraMotion','运镜'],['action','人物动作','textarea'],
 ['expression','人物表情'],['environment','环境变化'],['light','灯光与色彩'],['dialogue','台词与旁白','textarea'],['sound','音效与音乐'],
 ['stillPrompt','静帧提示词','textarea'],['videoPrompt','视频提示词','textarea'],
];
const opLabels={create_node:'创建节点',update_node:'修改节点',connect_nodes:'连接节点'};
const orderOf=n=>Number(n.fields?.order)||Number.MAX_SAFE_INTEGER;
const byOrder=(a,b)=>orderOf(a)-orderOf(b)||a.id.localeCompare(b.id);
const titles=n=>n?.title||n?.text?.trim().slice(0,24)||n?.id||'未命名';
const durationOf=n=>Math.max(0,Number(n?.fields?.duration)||0);
const showOrder=n=>orderOf(n)===Number.MAX_SAFE_INTEGER?'—':String(orderOf(n)).padStart(2,'0');
const fieldValue=(node,key)=>node.fields?.[key]??'';
const candidates=(jobs,canvasId,nodeId)=>jobs.filter(j=>j.params?.canvasId===canvasId&&j.params?.nodeId===nodeId)
 .flatMap(j=>j.assets??[]).filter(a=>a.mime.startsWith('video/'));

function downloadJSON(name,value){
 const href=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
 const a=document.createElement('a');
 a.href=href;
 a.download=name;
 a.click();
 setTimeout(()=>URL.revokeObjectURL(href),5000);
}

function parsePlan(raw){
 const data=typeof raw==='string'?JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi,'')):raw;
 const operations=Array.isArray(data)?data:data?.operations;
 if(!Array.isArray(operations)||operations.length>80)throw Error('方案须包含 operations 数组，最多 80 条操作。');
 if(operations.some(op=>!op||!Object.hasOwn(opLabels,op.tool)))throw Error('方案包含未允许的操作类型。');
 return {summary:typeof data?.summary==='string'?data.summary:'',operations};
}

function Button({primary=false,children,...props}){
 return <button type="button" className={'studio-panel-button'+(primary?' is-primary':'')} {...props}>{children}</button>;
}

function Attachment({asset,remove,focus}){
 const video=asset.mime==='video/mp4';
 const preview=video?<video muted preload="metadata" src={asset.url+'#t=0.1'}/>:<img src={asset.url} alt=""/>;
 return <div className="dc-attachment" title={asset.name}>
  {focus?<button type="button" aria-label={'定位 '+asset.name} onClick={focus}>{preview}</button>:preview}
  <span>{video?'视频':'图片'}</span>
  {remove&&<button className="dc-remove" type="button" aria-label={'移除 '+asset.name} onClick={remove}><X size={12}/></button>}
 </div>;
}

function Director({draft,submitted,restore,upload,assets,cid,version,dirty,selected,doc,api,uid,act,change,jobs,config,muse,confirmAction,create,pid,focusNodes,revertDirector,runNodes}){
 const [attached,setAttached]=useState([]),[uploading,setUploading]=useState(false),[library,setLibrary]=useState(false);
 const picker=useRef(null),uploadingRef=useRef(false);
 const [instruction,setInstruction]=useState(''),[manual,setManual]=useState('');
 const [choice,setChoice]=useState(''),[importing,setImporting]=useState(false);
 const [modelChoice,setModelChoice]=useState('');
 const [preview,setPreview]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const request=useRef(null),log=useRef(null),input=useRef(null),live=useRef(null);
 live.current={cid,version,dirty,doc};
 const history=jobs.filter(j=>j.params?.director===true&&j.params?.canvasId===cid).reverse();
 const latest=history.at(-1);
 const waiting=history.some(j=>['queued','running'].includes(j.status));
 const museAgent=muse?.online&&muse.models?.some(m=>m.kind==='agent');
 const agentModels=(config.models?.agent||[]).filter(m=>m.enabled&&m.available),agentModel=agentModels.some(m=>m.id===modelChoice)?modelChoice:config.agentModel;
 const provider=choice||(agentModel?'new-api':museAgent?'muse':'local');
 const local=provider==='local',expectedCost=local?0:config.prices.agent;
 const fresh=p=>p&&live.current.cid===p.cid&&live.current.version===p.version&&live.current.doc===p.doc&&!live.current.dirty;
 const disabled=busy||uploading||dirty||waiting||!pid||(!instruction.trim()&&!attached.length)||(provider==='muse'&&(!museAgent||attached.length>0));
 const checkFiles=items=>{
  if(items.length>4)throw Error('每条消息最多添加 4 份素材');
  if(items.some(a=>!['image/png','image/jpeg','image/webp','video/mp4'].includes(a.mime)))throw Error('请使用 PNG、JPG、WebP 或 MP4');
  if(items.filter(a=>a.mime==='video/mp4').length>1)throw Error('每次最多添加一段 MP4 视频');
  if(items.some(a=>a.bytes>20*1024*1024)||items.reduce((sum,a)=>sum+a.bytes,0)>30*1024*1024)throw Error('单份素材最多 20 MB，合计最多 30 MB');
 };
 async function attach(files){
  if(!files.length||busy||uploadingRef.current||!pid)return;
  uploadingRef.current=true;setUploading(true);setError('');setLibrary(false);
  try{
   checkFiles([...attached,...files.map(f=>({bytes:f.size,mime:f.type}))]);
   for(const f of files){
    const a=await upload(f);
    setAttached(prev=>[...prev,a]);
   }
   input.current?.focus();
  }catch(e){setError(e.message);}finally{uploadingRef.current=false;setUploading(false);}
 }
 function choose(a){
  try{
   const items=[...attached,a];checkFiles(items);
   setAttached(items);setLibrary(false);setError('');input.current?.focus();
  }catch(e){setError(e.message);}
 }
 useEffect(()=>{
  const el=input.current;
  if(!el)return;
  function size(){el.style.height='auto';el.style.height=el.scrollHeight+'px';}
  size();
  let width=el.clientWidth;
  const observer=new ResizeObserver(()=>{if(el.clientWidth!==width){width=el.clientWidth;size();}});
  observer.observe(el);return()=>observer.disconnect();
 },[instruction]);
 useEffect(()=>{
  if(log.current)log.current.scrollTop=latest||preview||error?log.current.scrollHeight:0;
 },[latest?.id,latest?.status,preview,importing,error,draft?.operations?.length,version]);
 const send=async()=>{
  if(disabled)return;
  setBusy(true);setError('');
  const snapshot=live.current;
  const body={version,instruction:instruction.trim()||(local?'添加参考素材':'分析附件并添加到画布，说明各自适合的参考用途'),selected,expectedCost,provider,...(provider==='new-api'?{model:agentModel}:{}),autoApply:true,...(attached.length?{assetIds:attached.map(a=>a.id)}:{})};
  try{
   if(!local&&!await confirmAction((attached.length?'将发送本次附件的图片预览或视频采样帧，并在画布中绑定原素材。':'')+'将指令、画布文字、节点信息和最近五轮对话发送给 '+(museAgent&&provider==='muse'?'Muse Spark':agentModel)+'，冻结 '+expectedCost+' 测试积分。允许自动创建、连线及编辑选中节点？'))return;
   if(!fresh(snapshot))throw Error('画布已变化，请保存后重新提交。');
   let target=cid;
   if(!target){
    const created=await create(body.instruction.slice(0,32),{nodes:[],edges:[]});
    if(!created)throw Error('未创建画布，附件保留在当前项目。');
    target=created.id;body.version=created.version;
   }
   restore();
   const signature=JSON.stringify([target,body]);
   if(request.current?.signature!==signature)request.current={signature,key:uid()};
   await act(async()=>{
    const result=await api('/canvases/'+target+'/direct',{...body,live:true},'POST',request.current.key);
    submitted(target,result);
    return result;
   });
   setInstruction('');setAttached([]);setLibrary(false);setPreview(null);request.current=null;requestAnimationFrame(()=>input.current?.focus());
  }catch(e){setError(e.message);}finally{setBusy(false);}
 };
 const inspect=async raw=>{
  setError('');setPreview(null);setBusy(true);
  const snapshot=live.current;
  try{
   const plan=parsePlan(raw);
   const result=plan.operations.length?await api('/canvases/'+cid+'/tools',{version,operations:plan.operations}):{document:doc};
   if(!fresh(snapshot))throw Error('画布已变化，请保存后重新预览。');
   setPreview({...snapshot,...plan,result:result.document});
  }catch(e){setError(e.message);}finally{setBusy(false);}
 };
 const apply=async()=>{
  if(!fresh(preview)){setError('预览已过期，请重新校验。');return;}
  if(!await confirmAction('确认应用这 '+preview.operations.length+' 项画布操作？'))return;
  if(!fresh(preview)){setError('画布已变化，请保存后重新预览。');return;}
  change(preview.result);setPreview(null);setImporting(false);
 };
 async function revert(job){
  const snapshot=live.current;
  setBusy(true);setError('');
  try{
   const prior=await api('/canvases/'+cid+'/history?version='+job.params.canvasVersion);
   if(!fresh(snapshot)||version!==job.result.execution.version)throw Error('已发生其他修改，请从版本记录恢复。');
   revertDirector(prior.document);
  }catch(e){setError(e.message);}finally{setBusy(false);}
 }
 const suggest=text=>{setInstruction(text);input.current?.focus();};
 const examples=local?['创建图片工作流','创建角色：小舟','创建三个分镜','列出节点']:['为雨夜重逢设计三个分镜','创建角色和场景并连接到图片节点','检查当前画布的镜头衔接'];
 return <>
  <div className="studio-panel-heading dc-header">
   <h2><Sparkles size={16}/>AI 导演</h2>
   <span className="dc-sync">{waiting?'规划中':dirty?'待保存':cid?'已连接画布':'新对话'}</span>
   <div>{cid&&<button type="button" aria-label="导入 Codex 操作" title="导入 Codex 操作" aria-expanded={importing} onClick={()=>setImporting(!importing)}><FileJson size={16}/></button>}</div>
  </div>
  <div className="dc-log" ref={log} role="log" aria-label="导演对话">
   {!history.length&&<div className="dc-welcome">
    <h3>{local?'从一个画布指令开始':'想拍一个怎样的故事？'}</h3>
    <p>{local?'本地指令可创建、修改和连接节点。连接导演模型后可自由对话。':'可以先聊创意，也可以让我直接搭建工作流。选中画布节点后，告诉我想改哪里。'}</p>
    {examples.map(text=><button type="button" key={text} onClick={()=>suggest(text)}>{text}<ArrowUpRight size={14}/></button>)}
   </div>}
   {history.map(job=>{
    const exec=job.result?.execution,applied=exec?.state==='applied',current=applied&&exec.version===version&&!dirty;
    let raw=job.result?.text;
    if(job.params.attachments&&raw&&!raw.trim().startsWith('{')&&raw.includes('{')){
     try{const plan=JSON.parse(raw.slice(raw.indexOf('{')));if(Array.isArray(plan.operations))raw=JSON.stringify(plan);}catch{}
    }
    let plan;
    if(raw)try{plan=parsePlan(raw);}catch{}
    const ids=exec?.targets??[];
    const generators=doc.nodes.filter(n=>ids.includes(n.id)&&['image','video'].includes(n.type)).map(n=>n.id);
    const pending=['queued','running'].includes(job.status);
    const opName=op=>op.tool==='connect_nodes'?'连接节点':op.tool==='update_node'?'修改节点':op.title||op.node?.title||({prompt:'提示词',image:'图片生成',video:'视频生成',output:'结果预览',shot:'镜头',scene:'场景',character:'角色',asset:'参考素材'})[op.type||op.node?.type]||'创建节点';
    const label=id=>doc.nodes.find(n=>n.id===id)?.title||plan?.operations.find(o=>o.node?.id===id)?.node?.title||id;
    const recentJobs=generators.map(id=>jobs.find(j=>j.params?.nodeId===id&&j.created_at>=job.created_at)).filter(Boolean);
    const running=recentJobs.some(j=>['running','queued','blocked'].includes(j.status));
    const complete=generators.length>0&&recentJobs.length===generators.length&&recentJobs.every(j=>j.status==='succeeded');
    const latestOp=draft?.operations?.at(-1);
    return <div className="dc-turn" key={job.id}>
     <div className="dc-user">{job.params.attachments?.length>0&&<div className="dc-attached">{job.params.attachments.map((ref,i)=>{
      const aid=job.params.assetIds[i],node=doc.nodes.find(n=>n.id===ref.id&&n.assetId===aid);
      const asset=assets.find(a=>a.id===aid)??{url:'/api/assets/'+encodeURIComponent(aid)+'/file',name:ref.name,mime:ref.kind==='video'?'video/mp4':'image/jpeg'};
      return <Attachment key={aid} asset={asset} focus={node?()=>focusNodes([node.id]):null} remove={null}/>;
     })}</div>}{job.prompt}</div>
     <div className="dc-author"><Sparkles size={14}/>{job.params.provider==='local'?'本地指令':job.model}<time>{new Date(job.created_at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</time></div>
     {pending?<div className="dc-thinking" role="status"><LoaderCircle size={15}/><span>{latestOp?opName(latestOp)+' · 已规划 '+draft.operations.length+' 项':draft?.stage==='planning'?'正在编排方案':job.status==='queued'?'任务排队中':'正在分析你的需求'}</span><Elapsed since={job.created_at}/></div>:
      job.status!=='succeeded'&&<span role="status">{statusLabels[job.status]??job.status}</span>}
     {job.error&&<p className="studio-panel-error">{job.error}</p>}
     {raw&&<p className="dc-answer">{plan?plan.summary:raw}</p>}
     {exec?.message&&<p className="studio-panel-warning">未修改画布 · {exec.message}</p>}
     {plan?.operations.length>0&&<details className="dc-tools">
      <summary>{applied?<><Check size={15}/>画布已更新<small>{exec.count} 项操作</small></>:<>查看 {plan.operations.length} 项操作</>}<ChevronRight size={14}/></summary>
      <ul className="studio-panel-ops">{plan.operations.map((op,i)=><li key={i}><button type="button" disabled={!applied||!doc.nodes.some(n=>n.id===(op.node?.id||op.id||op.to))} onClick={()=>focusNodes(op.tool==='connect_nodes'?[op.from,op.to]:[op.node?.id||op.id])}>{opLabels[op.tool]} · {op.tool==='connect_nodes'?label(op.from)+' → '+label(op.to):op.tool==='create_node'?opName(op):label(op.id)}</button></li>)}</ul>
     </details>}
     <div className="studio-panel-actions">
      {applied&&ids.some(id=>doc.nodes.some(n=>n.id===id))&&<Button onClick={()=>focusNodes(ids)}><MapPin size={13}/>{complete?'查看结果':'定位'}</Button>}
      {current&&<Button disabled={busy||running} onClick={()=>revert(job)} title="撤销本次画布操作"><RotateCcw size={13}/>撤销</Button>}
      {current&&generators.length>0&&!complete&&<Button primary disabled={busy||running} onClick={()=>{restore();runNodes(generators);}}><Play size={13}/>{running?'生成中':generators.length===1?(doc.nodes.find(n=>n.id===generators[0]).type==='image'?'生成图片':'生成视频'):'运行 '+generators.length+' 个节点'}</Button>}
      {(!exec||exec.state==='review')&&plan?.operations.length>0&&job.params.canvasVersion===version&&<Button disabled={busy||dirty} onClick={()=>inspect(raw)}>校验并预览</Button>}
      {(job.error||exec?.message)&&<Button onClick={()=>suggest(job.prompt)}>重新编辑</Button>}
     </div>
    </div>;
   })}
   {importing&&<section className="studio-panel-block">
    <strong>导入 Codex 操作</strong>
    <label>操作 JSON<textarea value={manual} onChange={e=>setManual(e.target.value)} rows={4} maxLength={50000} spellCheck={false} placeholder={'{"operations":[…]}'}/></label>
    <Button disabled={busy||dirty||!manual.trim()} onClick={()=>inspect(manual)}>校验并预览</Button>
   </section>}
   {preview&&<section className="studio-panel-block" aria-label="导演操作预览">
    <div className="studio-panel-heading"><h3>操作预览</h3><span>{preview.operations.length} 项</span></div>
    <pre>{JSON.stringify(preview.operations,null,2)}</pre>
    <div className="studio-panel-actions">{preview.operations.length>0&&<Button primary onClick={apply} disabled={!fresh(preview)}>应用到画布</Button>}<Button onClick={()=>setPreview(null)}>关闭预览</Button></div>
   </section>}
   {error&&<p className="studio-panel-error" role="alert">{error}</p>}
  </div>
  <div className="dc-footer"
   onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();}}
   onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();attach(Array.from(e.dataTransfer.files));}}}
   onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();attach(Array.from(e.clipboardData.files));}}}>
   {library&&<div className="dc-library" aria-label="选择项目素材">
    <div><strong>当前项目</strong><button type="button" onClick={()=>setLibrary(false)} aria-label="关闭素材选择"><X size={14}/></button></div>
    {!assets.some(a=>!a.mime.startsWith('audio/'))&&<p>暂无图片或视频，可从本机上传</p>}
    <div className="dc-library-grid">{assets.filter(a=>!a.mime.startsWith('audio/')).map(a=><button key={a.id} type="button" title={a.name} aria-label={'引用 '+a.name} disabled={attached.some(x=>x.id===a.id)||busy||uploading} onClick={()=>choose(a)}>
     {a.mime==='video/mp4'?<video muted preload="metadata" src={a.url+'#t=0.1'}/>:<img loading="lazy" src={a.url} alt=""/>}
     <span>{a.mime==='video/mp4'?'视频':'图片'}</span>
    </button>)}</div>
   </div>}
   <div className="dc-context"><span>{selected.length?'选中 '+selected.length+' 个节点':cid?'当前画布':'发送后新建画布'}</span><span>{uploading?'正在上传…':dirty?'等待画布保存':waiting?'正在处理…':local?'本地执行 · 免费':'导演 '+expectedCost+' 积分 / 次'}</span></div>
   {attached.length>0&&<div className="dc-attached">{attached.map(a=><Attachment key={a.id} asset={a} focus={null} remove={busy||uploading?null:()=>setAttached(attached.filter(x=>x.id!==a.id))}/>)}</div>}
   {attached.length>0&&<small className="dc-hint">{provider==='muse'?'请切换默认模型识别素材':local?'本地模式只绑定素材，不分析内容':'发送后同步参考节点 · 视频抽取 4 帧分析'}</small>}
   <input type="file" hidden className="dc-file" ref={picker} aria-label="上传导演附件" accept="image/png,image/jpeg,image/webp,video/mp4" multiple onChange={e=>{attach(Array.from(e.target.files));e.target.value='';}}/>
   <div className="dc-compose">
    <textarea aria-label="导演消息" ref={input} value={instruction} readOnly={busy} onChange={e=>setInstruction(e.target.value)} rows={2} maxLength={4000}
     onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();send();}}}
     placeholder={local?'输入指令，例如「创建场景：雨夜」':'描述想法，或拖入图片、视频作为参考…'}/>
    <div><button className="dc-add" type="button" title="上传图片或 MP4 视频（H.264，2–15 秒），每份最多 20 MB" aria-label="上传图片或视频" disabled={busy||uploading||attached.length>=4} onClick={()=>picker.current?.click()}><Paperclip size={16}/></button>
    <button className="dc-add" type="button" aria-label="从项目素材选择" title="从项目素材选择" disabled={busy||uploading||attached.length>=4} aria-expanded={library} onClick={()=>setLibrary(!library)}><Layers3 size={16}/></button>
    <select aria-label="导演模型" value={provider==='new-api'?'new-api:'+agentModel:provider} disabled={busy} onChange={e=>{const value=e.target.value;if(value.startsWith('new-api:')){setChoice('new-api');setModelChoice(value.slice(8));}else{setChoice(value);setModelChoice('');}}}>
     {agentModels.map(m=><option key={m.id} value={'new-api:'+m.id}>{m.id}</option>)}
     <option value="muse" disabled={!museAgent}>{museAgent?'Muse Spark':'Muse 未连接'}</option>
     <option value="local">本地指令</option>
    </select>
    <button type="button" disabled={disabled} onClick={send} title="发送 · Enter，换行 · Shift + Enter" aria-label="发送消息"><ArrowUp size={18}/></button></div>
   </div>
  </div>
 </>;
}

function Bible({doc,patch,field,selectNode,assets,selected}){
 const nodes=doc.nodes.filter(n=>Object.hasOwn(libraryTypes,n.type));
 const [active,setActive]=useState('');
 const node=nodes.find(n=>n.id===active)||nodes.find(n=>selected.includes(n.id))||nodes[0];
 const ref=assets.find(a=>a.id===node?.assetId);
 return <>
  <div className="studio-panel-heading"><h2>项目设定</h2><span>{nodes.length} 项</span></div>
  {!node?<p className="studio-panel-meta">当前画布没有设定节点。</p>:<>
   <label>设定条目<select value={node.id} onChange={e=>setActive(e.target.value)}>
    {nodes.map(n=><option key={n.id} value={n.id}>{libraryTypes[n.type]} · {titles(n)}</option>)}
   </select></label>
   <Button onClick={()=>selectNode(node.id)}><MapPin size={14}/>定位节点</Button>
   <label>名称<input value={node.title??''} maxLength={80} disabled={node.locked} onChange={e=>patch(node.id,{title:e.target.value})}/></label>
   <label>设定<textarea value={node.text??''} maxLength={4000} rows={6} disabled={node.locked} onChange={e=>patch(node.id,{text:e.target.value})}/></label>
   {libraryFields[node.type]&&<details>
    <summary>结构化设定</summary>
    {libraryFields[node.type].map(([key,label])=><label key={key}>{label}<input maxLength={250} disabled={node.locked} value={fieldValue(node,key)} onChange={e=>field(node.id,key,e.target.value)}/></label>)}
   </details>}
   {['character','scene','prop','costume','reference','style'].includes(node.type)&&<>
    <label>参考图<select value={node.assetId??''} disabled={node.locked} onChange={e=>patch(node.id,{assetId:e.target.value})}>
     <option value="">未绑定</option>
     {node.assetId&&!ref&&<option value={node.assetId}>已绑定 · 不在当前资产列表</option>}
     {assets.filter(a=>a.mime.startsWith('image/')).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
    </select></label>
    {ref&&<img className="studio-panel-media" src={ref.url} alt={ref.name} loading="lazy"/>}
   </>}
   <Button onClick={()=>patch(node.id,{locked:!node.locked})}>{node.locked?<LockOpen size={14}/>:<Lock size={14}/>} {node.locked?'解除锁定':'锁定设定'}</Button>
  </>}
 </>;
}

function Shots({doc,selected,selectNode,patch,field,cid,jobs}){
 const shots=doc.nodes.filter(n=>n.type==='shot').sort(byOrder);
 const [table,setTable]=useState(false),[active,setActive]=useState('');
 const node=shots.find(n=>n.id===active)||shots.find(n=>selected.includes(n.id))||shots[0];
 const parents=new Set(doc.edges.filter(e=>e.to===node?.id).map(e=>e.from));
 const children=new Set(doc.edges.filter(e=>e.from===node?.id).map(e=>e.to));
 const references=doc.nodes.filter(n=>parents.has(n.id)&&Object.hasOwn(libraryTypes,n.type));
 const related=jobs.filter(j=>j.params?.canvasId===cid&&children.has(j.params?.nodeId));
 return <>
  <div className="studio-panel-heading"><h2>分镜表</h2>
   <div className="studio-panel-toggle" role="group" aria-label="分镜视图">
    <Button title="分镜卡片" aria-label="分镜卡片" aria-pressed={!table} onClick={()=>setTable(false)}><List size={14}/></Button>
    <Button title="分镜表格" aria-label="分镜表格" aria-pressed={table} onClick={()=>setTable(true)}><Table2 size={14}/></Button>
   </div>
  </div>
  {!node?<p className="studio-panel-meta">当前画布没有分镜节点。</p>:<>
   {table?<div className="studio-panel-table"><table><thead><tr><th>编号</th><th>镜头</th><th>秒数</th></tr></thead><tbody>
    {shots.map(n=><tr key={n.id}><td>{showOrder(n)}</td><td><Button aria-pressed={node.id===n.id} onClick={()=>setActive(n.id)}>{titles(n)}</Button></td><td>{durationOf(n)||'—'}</td></tr>)}
   </tbody></table></div>:<label>镜头<select value={node.id} onChange={e=>setActive(e.target.value)}>
    {shots.map(n=><option key={n.id} value={n.id}>{showOrder(n)} · {titles(n)}</option>)}
   </select></label>}
   <div className="studio-panel-heading studio-panel-block"><h3>{titles(node)}</h3><Button title="画布中定位" aria-label="画布中定位" onClick={()=>selectNode(node.id)}><MapPin size={14}/></Button></div>
   <label>镜头名称<input value={node.title??''} maxLength={80} disabled={node.locked} onChange={e=>patch(node.id,{title:e.target.value})}/></label>
   {references.length>0&&<div className="studio-panel-actions">{references.map(n=><Button key={n.id} onClick={()=>selectNode(n.id)}>{libraryTypes[n.type]} · {titles(n)}</Button>)}</div>}
   <div className="studio-panel-fields">{shotFields.map(([key,label,type])=><label key={key} className={type==='textarea'?'full':''}>{label}
    {type==='textarea'?<textarea value={fieldValue(node,key)} maxLength={2000} rows={3} disabled={node.locked} onChange={e=>field(node.id,key,e.target.value)}/>
     :<input value={fieldValue(node,key)} type={type??'text'} min={type==='number'?1:undefined} maxLength={300} disabled={node.locked} onChange={e=>field(node.id,key,e.target.value)}/>}
   </label>)}</div>
   {related.length>0&&<details className="studio-panel-block"><summary>生成历史 · {related.length}</summary>
    <ul className="studio-panel-ops">{related.slice(0,12).map(j=><li key={j.id}>{new Date(j.created_at).toLocaleString('zh-CN')} · {j.model} · {statusLabels[j.status]??j.status}
     {(j.assets??[]).map(a=><a key={a.id} href={a.downloadUrl} download>{a.name}</a>)}</li>)}</ul>
   </details>}
  </>}
 </>;
}

function Timeline({doc,change,patch,field,selectNode,cid,dirty,jobs,assets,confirmAction}){
 const tracks=doc.nodes.filter(n=>n.type==='timeline');
 const [track,setTrack]=useState(''),[chosen,setChosen]=useState(''),[error,setError]=useState(''),[exporting,setExporting]=useState(false);
 const [candidate,setCandidate]=useState('');
 const timeline=tracks.find(n=>n.id===track)||tracks[0];
 const byId=new Map(doc.nodes.map(n=>[n.id,n]));
 const reviewIds=doc.edges.filter(e=>e.to===timeline?.id&&byId.get(e.from)?.type==='review').map(e=>e.from);
 const reviews=reviewIds.map(id=>byId.get(id)).sort(byOrder);
 const source=n=>doc.edges.find(e=>e.to===n.id&&byId.get(e.from)?.type==='video')?.from;
 const active=reviews.find(n=>n.id===chosen)||reviews[0];
 const versions=active?candidates(jobs,cid,source(active)):[];
 const media=active?.locked&&active.assetId?
  assets.find(a=>a.id===active.assetId&&a.mime.startsWith('video/'))||versions.find(a=>a.id===active.assetId):
  versions.find(a=>a.id===candidate)||versions[0];
 const approved=reviews.filter(n=>n.locked&&n.assetId);
 const move=(i,shift)=>{
  const list=[...reviews];
  if(i<0||i>=list.length||i+shift<0||i+shift>=list.length||!shift)return;
  const [item]=list.splice(i,1);
  list.splice(i+shift,0,item);
  const positions=new Map(list.map((n,index)=>[n.id,String(index+1)]));
  change({...doc,nodes:doc.nodes.map(n=>positions.has(n.id)?{...n,fields:{...n.fields,order:positions.get(n.id)}}:n)});
 };
 const approve=()=>{
  if(media)patch(active.id,{locked:true,assetId:media.id});
 };
 const exportFilm=async()=>{
  if(!await confirmAction('合成 '+approved.length+' 个已锁定镜头并下载 MP4？'))return;
  setError('');setExporting(true);
  try{
   const response=await fetch('/api/canvases/'+encodeURIComponent(cid)+'/film?timeline='+encodeURIComponent(timeline.id),{headers:{'X-Muse-Request':'1'}});
   if(!response.ok)throw Error((await response.json().catch(()=>null))?.error?.message||'成片导出失败');
   if(!response.headers.get('content-type')?.startsWith('video/'))throw Error('服务未返回视频文件');
   const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');
   a.href=url;a.download='muse-film.mp4';a.click();
   setTimeout(()=>URL.revokeObjectURL(url),5000);
  }catch(e){setError(e.message);}finally{setExporting(false);}
 };
 return <>
  <div className="studio-panel-heading"><h2>时间线</h2><span>{approved.length} / {reviews.length} 已锁定</span></div>
  {!timeline?<p className="studio-panel-meta">当前画布没有时间线节点。</p>:<>
   {tracks.length>1&&<label>剪辑时间线<select value={timeline.id} onChange={e=>setTrack(e.target.value)}>{tracks.map(n=><option key={n.id} value={n.id}>{titles(n)}</option>)}</select></label>}
   {!reviews.length&&<p className="studio-panel-meta">当前时间线没有连接已审核镜头。</p>}
   <ol className="studio-panel-track">{reviews.map((n,i)=><li key={n.id} draggable
    onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-muse-clip',n.id);}}
    onDragOver={e=>{if(e.dataTransfer.types.includes('application/x-muse-clip'))e.preventDefault();}}
    onDrop={e=>{
     e.preventDefault();e.stopPropagation();
     const id=e.dataTransfer.getData('application/x-muse-clip'),from=reviews.findIndex(r=>r.id===id);
     move(from,i-from);
    }}>
    <Button aria-pressed={active?.id===n.id} onClick={()=>setChosen(n.id)}>{String(i+1).padStart(2,'0')} · {titles(n)}{n.locked&&<Lock size={12}/>}</Button>
    <Button disabled={i===0} aria-label={'上移 '+titles(n)} title="上移" onClick={()=>move(i,-1)}><MoveUp size={13}/></Button>
    <Button disabled={i===reviews.length-1} aria-label={'下移 '+titles(n)} title="下移" onClick={()=>move(i,1)}><MoveDown size={13}/></Button>
   </li>)}</ol>
   {active&&<section className="studio-panel-block">
    <div className="studio-panel-heading"><h3>{titles(active)}</h3><Button title="画布中定位" aria-label="画布中定位" onClick={()=>selectNode(active.id)}><MapPin size={14}/></Button></div>
    {!active.locked&&versions.length>1&&<label>待审核版本<select value={media?.id??''} onChange={e=>setCandidate(e.target.value)}>
     {versions.map((a,i)=><option key={a.id} value={a.id}>候选 {versions.length-i} · {new Date(a.created_at).toLocaleString('zh-CN')}</option>)}
    </select></label>}
    {media?<video key={media.id} className="studio-panel-media" src={media.url} preload="metadata" controls/>
     :<p className="studio-panel-meta">{active.assetId?'已锁定素材不在当前资产列表。':'尚未生成可审核视频。'}</p>}
    <label>剪辑时长（秒，最长 60 秒）<input type="number" min="0" max="60" step="0.1" value={fieldValue(active,'duration')} onChange={e=>field(active.id,'duration',e.target.value)}/></label>
    <Button disabled={!active.locked&&!media} onClick={()=>active.locked?patch(active.id,{locked:false,assetId:''}):approve()}>
     {active.locked?<LockOpen size={14}/>:<Lock size={14}/>} {active.locked?'解除审核锁定':'通过审核并锁定当前素材'}
    </Button>
   </section>}
   <div className="studio-panel-actions">
    <Button disabled={!reviews.length} onClick={()=>downloadJSON('muse-timeline.json',{
     schema:1,canvasId:cid,timelineId:timeline.id,
     clips:reviews.map((n,i)=>({id:n.id,position:i+1,nodeId:source(n),title:titles(n),duration:durationOf(n)||null,approved:Boolean(n.locked),assetId:n.assetId||null})),
    })}><FileJson size={14}/>导出镜头清单</Button>
    <Button primary disabled={dirty||!approved.length||approved.length!==reviews.length||reviews.length>12||exporting} onClick={exportFilm}><Download size={14}/>{exporting?'合成中…':'导出 MP4'}</Button>
   </div>
   <p className="studio-panel-meta">全部镜头审核锁定后可合成，最多 12 段。导出为 720p、24 帧/秒的无声视频。</p>
   {error&&<p className="studio-panel-error" role="alert">{error}</p>}
  </>}
 </>;
}

function Templates({doc,create,ask,cid,muse,dirty,config}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const importWorkflow=async file=>{
  if(!file)return;
  setError('');
  try{
   if(file.size>2*1024*1024)throw Error('工作流文件不能超过 2 MB。');
   const data=JSON.parse(await file.text());
   const document=data.document??data;
   if(!Array.isArray(document?.nodes)||!Array.isArray(document?.edges))throw Error('文件缺少节点或连线。');
   await useTemplate({name:file.name.replace(/\.json$/i,''),document});
  }catch(e){setError(e.message);}
 };
 const useTemplate=async t=>{
  setBusy(true);setError('');
  try{
   const name=await ask('新画布名称',t.name);
   if(name?.trim())await create(name.trim().slice(0,80),templates.includes(t)?skillDocument(t,config):structuredClone(t.document));
  }catch(e){setError(e.message);}finally{setBusy(false);}
 };
 return <>
  <div className="studio-panel-heading"><h2>创作 Skills</h2><span>{templates.length} 个</span></div>
  <ul className="studio-panel-template-list">{templates.map(t=>{
   const blocked=templateAvailability(t,muse,config);
   return <li key={t.name}><div><strong>{t.name}</strong><small>{t.document.nodes.length} 个节点 · {t.document.edges.length} 条连接</small>
    {blocked&&<small className="studio-panel-warning">{blocked}</small>}</div>
    <Button disabled={busy||dirty} onClick={()=>useTemplate(t)}>使用</Button>
   </li>;
  })}</ul>
  <Button disabled={!cid||!doc.nodes.length} onClick={()=>downloadJSON('muse-workflow.json',{schema:1,document:doc})}><Download size={14}/>导出当前工作流</Button>
  <label>从 JSON 导入为新画布<input type="file" accept=".json,application/json" disabled={busy||dirty} onChange={e=>{const file=e.target.files?.[0];e.target.value='';importWorkflow(file);}}/></label>
  <p className="studio-panel-meta">导出清单保留素材编号，不含媒体文件。跨项目导入后请重新绑定素材。</p>
  {error&&<p className="studio-panel-error" role="alert">{error}</p>}
 </>;
}

export default function StudioPanel(props){
 const [tab,setTab]=useState('director'),[museStatus,setMuseStatus]=useState(null);
 const {doc,cid,change,muse,api}=props;
 useEffect(()=>{
  if(muse!=null||!api)return;
  let active=true;
  api('/muse').then(s=>{if(active)setMuseStatus(s);}).catch(()=>{if(active)setMuseStatus(null);});
  return ()=>{active=false;};
 },[muse,api]);
 const patch=(id,updates)=>change({...doc,nodes:doc.nodes.map(n=>n.id===id?{...n,...updates}:n)});
 const field=(id,key,value)=>{
  const node=doc.nodes.find(n=>n.id===id);
  if(node)patch(id,{fields:{...node.fields,[key]:value}});
 };
 const views={bible:Bible,shots:Shots,timeline:Timeline,templates:Templates};
 const View=views[tab];
 return <aside className="studio-panel" aria-label="影视制作工作台">
  <nav className="studio-panel-tabs" aria-label="制作视图">{tabs.map(([id,label,Icon])=>
   <button key={id} type="button" aria-pressed={tab===id} title={label} onClick={()=>setTab(id)}><Icon size={15}/><span>{label}</span></button>
  )}</nav>
  <div className="studio-panel-body dc-body" hidden={tab!=='director'}>
   <Director key={props.directorSession} {...props} muse={muse??museStatus}/>
  </div>
  {tab!=='director'&&<div className="studio-panel-body">
   {cid||tab==='templates'?<View key={cid+':'+tab} {...props} muse={muse??museStatus} patch={patch} field={field}/>:<p className="studio-panel-meta">请先打开一张画布。</p>}
  </div>}
 </aside>;
}
