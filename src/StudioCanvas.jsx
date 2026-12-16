import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {
 Bot, Pin, Sparkles, ChevronDown, Clipboard, Copy, Crosshair, Download, Group, Image as ImageIcon,
 LayoutGrid, Link2, ListTree, Maximize, Minimize, Minus, Play, Plus, Redo2,
 Save, Scan, Trash2, Undo2, Upload, Video, Workflow, X,
} from 'lucide-react';
import {skillDocument} from '../lib/templates.mjs';
import DirectorDock from './DirectorDock.jsx';
import StudioPanel,{templates,templateAvailability} from './StudioPanel.jsx';
import {W,H,nodeHeight,nodeWidth,bounds,generated,canvasScene,frameScope} from './canvas-layout.mjs';
import {OutputFrame,AssetViewer,LivePlan,MediaCopyActions} from './CanvasOutput.jsx';
import './studio-canvas.css';
import './canvas-live.css';

const EMPTY={nodes:[],edges:[]};
const starter={
 nodes:[{id:'prompt',type:'prompt',x:60,y:100,text:''},{id:'image',type:'image',x:400,y:100,size:'auto'},{id:'output',type:'output',x:740,y:100}],
 edges:[{from:'prompt',to:'image'},{from:'image',to:'output'}]
};
const DEFAULT_VIEW={x:38,y:38,z:.86};
const TITLES={
 prompt:'提示词',asset:'参考素材',image:'生成图片',video:'生成视频',output:'结果预览',
 text:'文本',note:'备注',audio:'音频',file:'文件',group:'分组',world:'世界观',
 script:'剧本',biography:'人物小传',character:'角色',portrait:'角色三视图',
 expression:'角色表情',costume:'服装',scene:'场景',prop:'道具',style:'美术风格',
 storyboard:'分镜表',shot:'镜头',camera:'摄影',reference:'参考素材',dialogue:'对白',
 review:'镜头审核',timeline:'时间线',export:'导出',
};
const STATUS={queued:'排队中',running:'生成中',succeeded:'已完成',failed:'失败',cancelled:'已取消',uncertain:'待核对',blocked:'等待依赖',stale:'待更新'};
const sources=n=>!generated(n)&&!['output','group','review','timeline','export'].includes(n.type);
const members=n=>n.type==='group'?String(n.fields?.members||'').split(',').filter(Boolean):[];
const clamp=(v,min,max)=>Math.min(max,Math.max(v,min));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

/** @param {React.ComponentProps<'button'> & {label:string,icon?:import('lucide-react').LucideIcon,primary?:boolean}} props */
function Tool({label,icon:Icon,children,primary=false,...rest}){
 return <button type="button" title={label} aria-label={label} className={`sc-tool ${primary?'sc-primary':''} ${children?'sc-labelled':''}`} {...rest}>
  {Icon&&<Icon size={16} aria-hidden/>}{children}
 </button>;
}

function arrangeDocument(doc,ids){
 const chosen=(ids.length?doc.nodes.filter(n=>ids.includes(n.id)):doc.nodes).filter(n=>!n.locked);
 const level=new Map(chosen.map(n=>[n.id,0])),placed=new Map(),rows=new Map(),origin=bounds(chosen);
 for(let pass=1;pass<chosen.length;pass++){
  let changed=false;
  for(const {from,to} of doc.edges)if(level.has(from)&&level.has(to)&&level.get(to)<=level.get(from)){
   level.set(to,Math.min(level.get(from)+1,chosen.length-1));changed=true;
  }
  if(!changed)break;
 }
 for(const n of chosen){
  const col=level.get(n.id),offset=rows.get(col)||0;
  placed.set(n.id,{x:origin.x+col*(W+74),y:origin.y+offset});rows.set(col,offset+nodeHeight(n)+52);
 }
 return {...doc,nodes:doc.nodes.map(n=>placed.has(n.id)?{...n,...placed.get(n.id)}:n)};
}

function Media({asset}){
 if(!asset)return null;
 return <div className="sc-media">
  {asset.mime?.startsWith('video/')?<video src={asset.url} controls preload="metadata"/>:
   asset.mime?.startsWith('audio/')?<audio src={asset.url} controls preload="none"/>:
   asset.mime?.startsWith('image/')?<img src={asset.url} alt={asset.name} loading="lazy"/>:null}
  {asset.downloadUrl&&<a href={asset.downloadUrl} download title="下载素材" aria-label="下载素材"><Download size={13}/></a>}
 </div>;
}

function GenerationOptions({node,config,muse,update,hasClip}){
 const kind=node.type,gatewayMenu=(config.models?.[kind]||[]).filter(m=>m.enabled&&m.available&&m.capability),menu=(muse.models||[]).filter(m=>m.kind===kind),usingMuse=node.provider==='muse',usingGateway=!usingMuse&&Boolean(node.model);
 const model=usingMuse?menu.find(m=>m.id===node.model)||menu[0]:gatewayMenu.find(m=>m.id===node.model)||gatewayMenu.find(m=>m.id===config[kind+'Model']);
 const cap=usingMuse?model:usingGateway?model?.capabilities:config.capabilities?.[kind];
 const clip=hasClip&&kind==='video'&&!usingMuse;
 const choice=usingMuse?`muse:${node.model||model?.id||''}`:node.model?`tuzi:${node.model}`:'default';
 function setChoice(v){
  const base={model:undefined,provider:undefined,size:undefined,ratio:undefined,duration:undefined,resolution:undefined};
  if(v.startsWith('muse:'))Object.assign(base,{model:v.slice(5),provider:'muse'});
  else if(v.startsWith('tuzi:'))Object.assign(base,{model:v.slice(5)});
  update(base);
 }
 const options=(name,key,values)=>values?.length?<label>{name}<select disabled={node.locked} value={node[key]??''} onChange={e=>update({[key]:e.target.value===''?undefined:key==='duration'?Number(e.target.value):e.target.value})}>
  <option value="">默认</option>{values.map(v=><option key={v.value??v} value={v.value??v}>{v.label??(key==='duration'?`${v} 秒`:v)}</option>)}
 </select></label>:null;
 return <div className="sc-parameters">
  <label>模型<select value={choice} disabled={node.locked} onChange={e=>setChoice(e.target.value)}>
   <option value="default">{clip?(config.referenceVideoModel?'Seedance 2.5 · 原视频参考':'原视频参考未配置'):config[kind+'Model']||'默认模型未配置'}</option>
   {gatewayMenu.filter(m=>m.id!==config[kind+'Model']||m.id===node.model).map(m=><option key={'tuzi-'+m.id} value={`tuzi:${m.id}`}>{m.id} · tuzi-api</option>)}
   {usingGateway&&!gatewayMenu.some(m=>m.id===node.model)&&<option disabled value={choice}>{node.model} · 不可用</option>}
   {usingMuse&&!menu.some(m=>m.id===node.model)&&<option value={choice}>{node.model||'Muse'} · 未同步</option>}
   {menu.map(m=><option key={m.id} value={`muse:${m.id}`}>{m.id}</option>)}
  </select></label>
  {usingMuse&&<small>{muse.online?cap?`最多 ${cap.maxReferences??0} 张参考图`:'模型未同步':'Muse 服务未连接'}</small>}
  {!usingMuse&&kind==='image'&&options((node.model||config.imageModel)==='gpt-image-2'?'请求尺寸':'尺寸','size',cap?.sizes)}
  {options('比例','ratio',cap?.ratios)}
  {kind==='video'&&options('时长','duration',cap?.durations)}
  {clip?<label>清晰度<select aria-label="参考视频清晰度" disabled={node.locked} value={['480p','2K'].includes(node.resolution)?node.resolution:'720p'} onChange={e=>update({resolution:e.target.value})}>
   <option value="720p">720p</option><option value="480p">480p</option>{node.resolution==='2K'&&<option disabled value="2K">2K 不可用</option>}
  </select></label>:options('清晰度','resolution',cap?.resolutions)}
 </div>;
}

export default function StudioCanvas(ctx){
 const {state,pid,assets,jobs,config,api,uid,ask,confirmAction,act,action,notify,upload}=ctx;
 const canvases=state.canvases.filter(c=>c.project_id===pid),active=canvases.find(c=>c.id===ctx.initialCanvasId);
 const [cid,setCid]=useState(active?.id||''),[version,setVersion]=useState(active?.version||0);
 const [directorSession,setDirectorSession]=useState(0);
 const [doc,setDoc]=useState(active?.document||EMPTY),working=useRef(active?.document||EMPTY);
 const [dirty,setDirty]=useState(false),[saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');
 const [revisions,setRevisions]=useState([]);
 const [selected,setSelected]=useState([]),[linkFrom,setLinkFrom]=useState('');
 const [view,setView]=useState(DEFAULT_VIEW),[viewport,setViewport]=useState({w:900,h:550});
 const [marquee,setMarquee]=useState(null),[panelOpen,setPanelOpen]=useState(true);
 const [expanded,setExpanded]=useState(false),[palette,setPalette]=useState(false),[context,setContext]=useState(null);
 const [muse,setMuse]=useState({models:[],online:false}),[status,setStatus]=useState(/** @type {{stale?:string[],paused?:string[],canvas?:any}} */ ({})),[busy,setBusy]=useState(false);
 const [canvasJobsSnapshot,setCanvasJobsSnapshot]=useState(null);
 const history=useRef({past:[],future:[]}),[historyTick,setHistoryTick]=useState(0);
 const [clipboardReady,setClipboardReady]=useState(false),clipboard=useRef(null);
 const board=useRef(null),fileInput=useRef(null),gesture=useRef(null),savePromise=useRef(null);
 const optimistic=useRef(new Map()),workingCid=useRef(cid),workingVersion=useRef(version),runAttempt=useRef(null);
 const space=useRef(false),busyGuard=useRef(false),creating=useRef(false);

 const setDocument=useCallback(next=>{
  working.current=next;
  setDoc(next);
 },[]);
 const draftKey=id=>`muse:canvas:draft:${state.user.id}:${id}`;
 function stash(id,baseVersion,value){
  if(!id)return;
  try{sessionStorage.setItem(draftKey(id),JSON.stringify({version:baseVersion,document:value}));}catch{}
 }
 function clearDraft(id){try{sessionStorage.removeItem(draftKey(id));}catch{}}
 function pushHistory(previous){
  history.current.past=[...history.current.past.slice(-59),previous];
  history.current.future=[];
  setHistoryTick(n=>n+1);
 }
 function change(next){
  if(equal(working.current,next))return;
  pushHistory(working.current);
  setDocument(next);setDirty(true);stash(workingCid.current,workingVersion.current,next);
 }
 function undo(redo=false){
  const target=redo?'future':'past',other=redo?'past':'future';
  const next=history.current[target].pop();
  if(!next)return;
  history.current[other].push(working.current);
  setHistoryTick(n=>n+1);setDocument(next);setDirty(true);setLinkFrom('');
  setSelected(old=>old.filter(id=>next.nodes.some(n=>n.id===id)));
  stash(workingCid.current,workingVersion.current,next);
 }
 function revertDirector(previous){
  if(!equal(history.current.past.at(-1),previous))pushHistory(previous);
  undo();focusNodes([],previous);
 }
 function recover(c){
  if(!c)return;
  try{
   const draft=JSON.parse(sessionStorage.getItem(draftKey(c.id)));
   if(draft?.version===c.version&&Array.isArray(draft.document?.nodes)&&Array.isArray(draft.document?.edges)){
    if(!equal(c.document,draft.document)){
     pushHistory(c.document);setDocument(draft.document);setDirty(true);
    }else clearDraft(c.id);
   }else if(draft?.document){
    // Preserve the original edit base. Retrying this draft must never overwrite
    // a more recent server version without resolving the conflict.
    workingVersion.current=draft.version;
    setVersion(draft.version);
    setSaveError('服务器版本已变化。本地草稿仍保留，可导出后再载入服务器版本。');
    setDocument(draft.document);setDirty(true);
   }
  }catch{}
 }
 useEffect(()=>{recover(active);},[]);
 useEffect(()=>{
  let valid=true;
  const sync=()=>api('/muse').then(x=>{if(valid)setMuse(x);}).catch(()=>{if(valid)setMuse(m=>({...m,online:false}));});
  sync();
  const timer=setInterval(sync,30000);
  return()=>{valid=false;clearInterval(timer);};
 },[api]);
 const contextJobs=useMemo(()=>{
  const listed=jobs.filter(j=>j.params?.canvasId===cid);
  const map=new Map((canvasJobsSnapshot?.id===cid?canvasJobsSnapshot.jobs:[]).map(j=>[j.id,j]));
  for(const job of listed){if(!map.has(job.id)||map.get(job.id).updated_at<=job.updated_at)map.set(job.id,job);}
  return [...map.values()].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
 },[jobs,cid,canvasJobsSnapshot]);
 const canvasJobs=useMemo(()=>contextJobs.filter(j=>j.params?.nodeId),[contextJobs]);
 const [previewEvent,setPreviewEvent]=useState(null),[arrived,setArrived]=useState([]);
 const [viewer,setViewer]=useState(null);
 const syncSeq=useRef(0);
 const scene=useMemo(()=>canvasScene(doc),[doc]);
 function acceptJobs(id,result){
  if(workingCid.current!==id||!result.jobs?.length)return;
  setCanvasJobsSnapshot(old=>{
   const map=new Map((old?.id===id?old.jobs:[]).map(j=>[j.id,j]));
   for(const j of result.jobs)if(!map.has(j.id)||map.get(j.id).updated_at<=j.updated_at)map.set(j.id,j);
   return {id,jobs:[...map.values()]};
  });
 }
 async function syncStatus(id=cid){
  if(!id||workingCid.current!==id)return;
  const seq=++syncSeq.current;
  try{
   const result=await api('/canvases/'+id+'/status?version='+workingVersion.current);
   if(workingCid.current===id&&syncSeq.current===seq){
    setStatus(result);
    if(Array.isArray(result.jobs))setCanvasJobsSnapshot({id,jobs:result.jobs});
   }
  }catch{}
 }
 function submitted(id,result){
  if(id!==workingCid.current)return;
  acceptJobs(id,result);
  syncStatus(id);
 }
 const jobState=jobs.filter(j=>j.params?.canvasId===cid).map(j=>j.id+':'+j.status).join('|');
 useEffect(()=>{syncStatus(cid);},[cid,version,jobState]);
 const hasActive=contextJobs.some(j=>['queued','running','blocked'].includes(j.status));
 const planning=contextJobs.find(j=>j.params?.director&&['queued','running'].includes(j.status));
 const draft=planning&&previewEvent?.jobId===planning.id?previewEvent.preview:null;
 useEffect(()=>{
  if(!cid||!hasActive)return;
  const stream=typeof EventSource==='undefined'?null:new EventSource('/api/canvases/'+cid+'/events');
  let connected=false,timer,valid=true;
  const fallback=()=>{
   clearTimeout(timer);
   timer=setTimeout(()=>{if(valid){syncStatus(cid);fallback();}},connected?10000:1500);
  };
  if(stream){
   stream.onmessage=e=>{
    if(!valid||workingCid.current!==cid)return;
    const event=JSON.parse(e.data);
    if(event.heartbeat||event.cid!==cid)return;
    if(event.preview){setPreviewEvent(event);return;}
    if(event.ready){connected=true;fallback();}
    syncStatus(cid);
    if(!event.ready)ctx.refresh().catch(()=>{});
   };
   stream.onerror=()=>{connected=false;fallback();};
  }
  const wake=()=>{if(!document.hidden)syncStatus(cid);};
  document.addEventListener('visibilitychange',wake);fallback();
  return()=>{valid=false;stream?.close();clearTimeout(timer);document.removeEventListener('visibilitychange',wake);};
 },[cid,hasActive]);
 useEffect(()=>{
  if(!arrived.length)return;
  const timer=setTimeout(()=>setArrived([]),1400);
  return()=>clearTimeout(timer);
 },[arrived]);
 useEffect(()=>{
  const el=board.current;
  if(!el)return;
  let lastWidth=el.clientWidth;
  const sync=()=>{
   if(!el.clientWidth||!el.clientHeight)return;
   const size={w:el.clientWidth,h:el.clientHeight};
   setViewport(size);
   if((lastWidth>550)!==(size.w>550)&&!gesture.current)fit(working.current.nodes,size,working.current);
   lastWidth=size.w;
  };
  sync();
  if(working.current.nodes.length&&working.current.nodes.length<=24){
   fit(working.current.nodes,{w:el.clientWidth,h:el.clientHeight},working.current);
  }
  const observer=new ResizeObserver(sync);observer.observe(el);
  return()=>observer.disconnect();
 },[cid]);
 function scale(delta,point){
  const center=point||{x:viewport.w/2,y:viewport.h/2};
  setView(v=>{
   const z=clamp(v.z*delta,.18,2.25),f=z/v.z;
   return {z,x:center.x-(center.x-v.x)*f,y:center.y-(center.y-v.y)*f};
  });
 }
 useEffect(()=>{
  const el=board.current;
  if(!el)return;
  const onWheel=e=>{
   if(e.target.closest('textarea,select,input,video,audio'))return;
   const scroll=e.target.closest('.sc-node-body');
   if(!e.ctrlKey&&!e.metaKey&&scroll&&scroll.scrollHeight>scroll.clientHeight&&
    (e.deltaY>0?scroll.scrollTop<scroll.scrollHeight-scroll.clientHeight:scroll.scrollTop>0))return;
   e.preventDefault();
   if(e.ctrlKey||e.metaKey){
    const rect=el.getBoundingClientRect();
    scale(Math.exp(-e.deltaY*.007),{x:e.clientX-rect.left,y:e.clientY-rect.top});
   }else setView(v=>({...v,x:v.x-(e.shiftKey?e.deltaY:e.deltaX),y:v.y-(e.shiftKey?0:e.deltaY)}));
  };
  el.addEventListener('wheel',onWheel,{passive:false});
  return()=>el.removeEventListener('wheel',onWheel);
 },[cid,viewport]);
 function fit(nodes=doc.nodes,area=viewport,source=doc){
  if(nodes.length){
   const layout=source===doc?scene:canvasScene(source);
   nodes=frameScope(layout,nodes.map(n=>n.id));
  }
  if(!nodes.length){setView(DEFAULT_VIEW);return;}
  const b=bounds(nodes),z=clamp(Math.min((area.w-62)/b.w,(area.h-74)/b.h),.18,1.18);
  setView({x:(area.w-b.w*z)/2-b.x*z,y:(area.h-b.h*z)/2-b.y*z,z});
 }
 function focusNodes(ids,document=working.current){
  const nodes=document.nodes.filter(n=>ids.includes(n.id));
  setSelected(nodes.map(n=>n.id));setLinkFrom('');
  fit(nodes.length?nodes:document.nodes,viewport,document);
 }
 const listedCanvas=canvases.find(c=>c.id===cid);
 const synced=status.canvas?.id===cid&&status.canvas.version>=(listedCanvas?.version||0)?status.canvas:listedCanvas;
 const [gestureTick,endGesture]=useState(0);
 useEffect(()=>{
  if(!synced||synced.version<=workingVersion.current||dirty||saving||gesture.current||working.current!==doc)return;
  const applied=contextJobs.find(j=>j.result?.execution?.state==='applied'&&j.result.execution.version===synced.version);
  if(!applied)return;
  if(applied.params.canvasVersion===workingVersion.current)pushHistory(working.current);
  else history.current={past:[],future:[]};
  workingVersion.current=synced.version;setVersion(synced.version);
  optimistic.current.set(cid,synced);setDocument(synced.document);
  ctx.onCanvasSaved?.(synced);
  setArrived(applied.result.execution.targets);
  focusNodes(applied.result.execution.targets,synced.document);
 },[synced,contextJobs,dirty,saving,doc,cid,historyTick,gestureTick]);
 function selectNode(id){
  const n=working.current.nodes.find(x=>x.id===id);
  if(!n)return;
  if(hidden.has(id))change({...working.current,nodes:working.current.nodes.map(g=>members(g).includes(id)?
   {...g,fields:{...g.fields,collapsed:'false'}}:g)});
  setSelected([id]);setView(v=>({...v,x:viewport.w/2-(n.x+W/2)*v.z,y:viewport.h/2-(n.y+nodeHeight(n)/2)*v.z}));
 }
 useEffect(()=>{
  const leave=e=>{if(dirty){e.preventDefault();e.returnValue='';}};
  window.addEventListener('beforeunload',leave);
  return()=>window.removeEventListener('beforeunload',leave);
 },[dirty]);

 async function save(){
  if(savePromise.current)return savePromise.current;
  const id=workingCid.current,revision=workingVersion.current,snapshot=working.current;
  if(!id||!dirty)return revision;
  setSaving(true);setSaveError('');
  const operation=api(`/canvases/${id}`,{version:revision,document:snapshot},'PATCH').then(c=>{
   optimistic.current.set(id,c);
   ctx.onCanvasSaved?.(c);
   if(workingCid.current!==id)return c.version;
   workingVersion.current=c.version;setVersion(c.version);
   if(working.current===snapshot){
    setDocument(c.document);setDirty(false);clearDraft(id);
   }else stash(id,c.version,working.current);
   return c.version;
  }).catch(e=>{
   if(workingCid.current===id)setSaveError(e.message);
   throw e;
  }).finally(()=>{savePromise.current=null;setSaving(false);});
  savePromise.current=operation;
  return operation;
 }
 useEffect(()=>{
  if(!dirty||!cid||saving||saveError||gesture.current)return;
  const timer=setTimeout(()=>save().catch(()=>{}),800);
  return()=>clearTimeout(timer);
 },[cid,doc,dirty,saving,saveError,historyTick]);
 async function leaveCurrent(){
  if(!dirty)return true;
  if(!saveError)try{
   await save();
   if(equal(optimistic.current.get(cid)?.document,working.current))return true;
  }catch{}
  return confirmAction('当前画布无法保存。保留本地草稿并切换画布？');
 }
 function show(c,keepComposer=false){
  if(!keepComposer&&workingCid.current!==c?.id)setDirectorSession(n=>n+1);
  workingCid.current=c?.id||'';workingVersion.current=c?.version||0;
  setCid(workingCid.current);setVersion(workingVersion.current);
  setDocument(c?.document||EMPTY);setDirty(false);setSaveError('');setSelected([]);setLinkFrom('');setStatus({});setPreviewEvent(null);setArrived([]);setViewer(null);
  history.current={past:[],future:[]};setHistoryTick(n=>n+1);setView(DEFAULT_VIEW);runAttempt.current=null;
  recover(c);
 }
 async function select(id){
  if(id===cid||!await leaveCurrent())return;
  if(!id){show();return;}
  try{show(await api(`/canvases/${id}`));}
  catch(e){notify(e.message);}
 }
 async function create(name,document){
  if(!pid){notify('请先创建项目');return;}
  if(creating.current)return;
  creating.current=true;
  try{
  if(!await leaveCurrent())return;
  const title=name||await ask('画布名称','新的创作画布');
  if(!title)return;
  try{
   const c=await act(()=>api('/canvases',{name:title,projectId:pid,document:document||EMPTY}),document?.nodes?.length?'已创建画布':'');
   // The first send creates a canvas before /direct. Keep its draft and idempotency key until acknowledged.
   optimistic.current.set(c.id,c);show(c,!workingCid.current);if(c.document.nodes.length)fit(c.document.nodes,viewport,c.document);
   return c;
  }catch{}
  }finally{creating.current=false;}
 }
 function reload(){
  action(async()=>{
   if(!await confirmAction('放弃本地草稿，载入服务器版本？'))return;
   const latest=await api(`/canvases/${cid}`);
   if(!latest)throw new Error('画布已不存在');
   clearDraft(cid);optimistic.current.set(cid,latest);show(latest);
  });
 }
 function downloadDraft(){
  const url=URL.createObjectURL(new Blob([JSON.stringify(working.current,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='muse-canvas-draft.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 }

 function point(e){const r=board.current.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
 function world(p){return {x:(p.x-view.x)/view.z,y:(p.y-view.y)/view.z};}
 function add(type,location,patch={}){
  if(working.current.nodes.length>=240){notify('画布最多 240 个节点');return;}
  const id=uid(),anchor=location||world({x:30,y:30});
  if(!location){
   const baseX=anchor.x,baseY=anchor.y;
   const columns=Math.max(1,Math.floor((viewport.w-25)/((W+25)*view.z)));
   for(let i=0;i<=working.current.nodes.length*4;i++){
    anchor.x=baseX+(i%columns)*(W+32);anchor.y=baseY+Math.floor(i/columns)*(H+36);
    if(!working.current.nodes.some(n=>Math.abs(n.x-anchor.x)<W+10&&Math.abs(n.y-anchor.y)<H+10))break;
   }
  }
  const n={id,type,x:Math.round(anchor.x),y:Math.round(anchor.y),text:'',...patch};
  if(!location&&(n.y+H)*view.z+view.y>viewport.h){
   setView(v=>({...v,y:viewport.h-(n.y+H)*v.z-25}));
  }
  if(!workingCid.current){
   setPalette(false);setContext(null);
   create('未命名画布',{nodes:[n],edges:[]}).then(c=>{if(c)setSelected([id]);});
   return;
  }
  change({...working.current,nodes:[...working.current.nodes,n]});
  setSelected([id]);setPalette(false);setContext(null);
  return id;
 }
 function update(id,patch){
  const current=working.current;
  change({...current,nodes:current.nodes.map(n=>n.id===id?{...n,...patch}:n)});
 }
 function group(){
  const memberIds=selected.filter(id=>working.current.nodes.some(n=>n.id===id&&n.type!=='group'));
  if(memberIds.length<2)return;
  if(memberIds.join(',').length>4000){notify('该分组过大，请拆分为多个组');return;}
  const b=bounds(working.current.nodes.filter(n=>memberIds.includes(n.id)));
  add('group',{x:b.x,y:b.y-H*.49},{title:'节点分组',fields:{members:memberIds.join(','),collapsed:'false'}});
 }
 function removeSelected(){
  if(!selected.length)return;
  const ids=new Set(working.current.nodes.filter(n=>selected.includes(n.id)&&!n.locked).map(n=>n.id));
  if(!ids.size)return;
  change({nodes:working.current.nodes.filter(n=>!ids.has(n.id)),edges:working.current.edges.filter(e=>!ids.has(e.from)&&!ids.has(e.to))});
  setSelected(selected.filter(id=>!ids.has(id)));if(ids.has(linkFrom))setLinkFrom('');
 }
 function copy(){
  const nodes=working.current.nodes.filter(n=>selected.includes(n.id));
  if(!nodes.length)return;
  clipboard.current={nodes,edges:working.current.edges.filter(e=>selected.includes(e.from)&&selected.includes(e.to))};
  setClipboardReady(true);
 }
 function paste(data=clipboard.current){
  if(!data?.nodes.length)return;
  const ids=new Map(data.nodes.map(n=>[n.id,uid()]));
  if(working.current.nodes.length+data.nodes.length>240||working.current.edges.length+data.edges.length>600){notify('粘贴会超过画布节点或连线限制');return;}
  const next=data.nodes.map(n=>({...n,id:ids.get(n.id),x:n.x+32,y:n.y+32,locked:false,
   ...(n.type==='group'?{fields:{...n.fields,members:members(n).map(id=>ids.get(id)).filter(Boolean).join(',')}}:{})}));
  change({nodes:[...working.current.nodes,...next],edges:[...working.current.edges,...data.edges.map(e=>({...e,from:ids.get(e.from),to:ids.get(e.to)}))]});
  setSelected(next.map(n=>n.id));
 }
 function connect(from,to){
  const d=working.current;
  if(from===to||d.edges.some(e=>e.from===from&&e.to===to))return;
  const a=d.nodes.find(n=>n.id===from),b=d.nodes.find(n=>n.id===to);
  if(clipTargets.has(from)&&b?.type==='image'){notify('视频参考不能连接到图片生成，请改连视频节点');return;}
  if(!a||!b||a.type==='group'||b.type==='group'||b.locked){notify('该节点无法连接');return;}
  if(generated(a)&&(generated(b)?a.type!=='image'||b.type!=='video':!['output','review'].includes(b.type))){
   notify('生成结果可连接到预览、审核，静帧也可作为视频参考');return;
  }
  if(generated(b)&&['output','review','timeline','export','audio','file'].includes(a.type)){notify('该生成节点不接受此输入');return;}
  if(d.edges.length>=600){notify('画布最多 600 条连线');return;}
  const seen=new Set(),reachable=[to];
  while(reachable.length){
   const id=reachable.pop();
   if(id===from){notify('连线会形成循环');return;}
   if(seen.has(id))continue;
   seen.add(id);reachable.push(...d.edges.filter(e=>e.from===id).map(e=>e.to));
  }
  change({...d,edges:[...d.edges,{from,to}]});setLinkFrom('');
 }
 function pointerStart(e,node){
  if(e.button!==0&&e.button!==1)return;
  if(e.target.closest('button,input,textarea,select,a,video,audio')&&!node)return;
  const p=point(e);
  setContext(null);
  if(!node&&e.target.closest('.sc-node'))return;
  if(!node&&(space.current||!e.shiftKey||e.button===1)){
   gesture.current={mode:'pan',p,view,clear:e.button===0&&!space.current&&!e.shiftKey};
  }else if(!node){
   gesture.current={mode:'box',p};setMarquee({x:p.x,y:p.y,w:0,h:0});
  }else{
   const ids=e.shiftKey||e.metaKey||e.ctrlKey?selected.includes(node.id)?selected.filter(i=>i!==node.id):[...selected,node.id]:
    selected.includes(node.id)?selected:[node.id];
   setSelected(ids);
   if(linkFrom){connect(linkFrom,node.id);return;}
   gesture.current={mode:'nodes',p,doc:working.current,ids:new Set(ids.flatMap(id=>{
    const n=working.current.nodes.find(x=>x.id===id);
    return n?[id,...members(n)]:[id];
   }))};
  }
  e.preventDefault();
  board.current.focus({preventScroll:true});
  e.currentTarget.setPointerCapture(e.pointerId);
 }
 function pointerMove(e){
  const g=gesture.current;
  if(!g)return;
  const p=point(e),dx=p.x-g.p.x,dy=p.y-g.p.y;
  if(!g.moved&&Math.abs(dx)+Math.abs(dy)<4)return;
  g.moved=true;
  if(g.mode==='pan')setView({...g.view,x:g.view.x+dx,y:g.view.y+dy});
  if(g.mode==='box')setMarquee({x:Math.min(g.p.x,p.x),y:Math.min(g.p.y,p.y),w:Math.abs(dx),h:Math.abs(dy)});
  if(g.mode==='nodes')setDocument({...g.doc,nodes:g.doc.nodes.map(n=>g.ids.has(n.id)&&!n.locked?
   {...n,x:clamp(Math.round((n.x+dx/view.z)/(e.altKey?1:8))*(e.altKey?1:8),-1e6,1e6),
    y:clamp(Math.round((n.y+dy/view.z)/(e.altKey?1:8))*(e.altKey?1:8),-1e6,1e6)}:n)});
 }
 function pointerEnd(e){
  const g=gesture.current;
  if(!g)return;
  gesture.current=null;endGesture(x=>x+1);
  if(g.mode==='nodes'&&g.moved&&!equal(g.doc,working.current)){
   pushHistory(g.doc);setDirty(true);stash(workingCid.current,workingVersion.current,working.current);
  }
  if(g.mode==='box'){
   const p=world(point(e)),origin=world(g.p),l=Math.min(p.x,origin.x),r=Math.max(p.x,origin.x);
   const t=Math.min(p.y,origin.y),b=Math.max(p.y,origin.y);
   setSelected(doc.nodes.filter(n=>!hidden.has(n.id)&&n.x+W>=l&&n.x<=r&&n.y+nodeHeight(n)>=t&&n.y<=b).map(n=>n.id));setMarquee(null);
  }
  if(g.mode==='pan'&&!g.moved&&g.clear){setSelected([]);setLinkFrom('');}
 }
 function onKeyboard(e){
  if(e.target.closest('button,textarea,input,select,video,audio'))return;
  const cmd=e.metaKey||e.ctrlKey,key=e.key.toLowerCase();
  if(cmd&&key==='z'){e.preventDefault();undo(e.shiftKey);}
  else if(cmd&&key==='y'){e.preventDefault();undo(true);}
  else if(cmd&&key==='s'){e.preventDefault();save().catch(()=>{});}
  else if(cmd&&key==='a'){e.preventDefault();setSelected(doc.nodes.filter(n=>!hidden.has(n.id)).map(n=>n.id));}
  else if(cmd&&key==='k'){e.preventDefault();setPalette(!palette);}
  else if(cmd&&key==='c'){e.preventDefault();copy();}
  else if(cmd&&key==='v'){e.preventDefault();paste();}
  else if(key==='delete'||key==='backspace'){e.preventDefault();removeSelected();}
  else if(key==='escape'){setContext(null);setPalette(false);setLinkFrom('');setSelected([]);setExpanded(false);}
  else if(key===' '){e.preventDefault();space.current=true;}
  else if(key==='+'||key==='=')scale(1.2);
  else if(key==='-')scale(1/1.2);
  else if(key==='0')fit();
 }
 useEffect(()=>{
  const release=()=>{space.current=false;};
  window.addEventListener('keyup',release);window.addEventListener('blur',release);
  return()=>{window.removeEventListener('keyup',release);window.removeEventListener('blur',release);};
 },[]);
 async function uploadReference(file,at){
  if(!file||!pid)return;
  if(!['image/png','image/jpeg','image/webp','video/mp4','audio/mpeg','audio/wav','audio/x-wav','audio/ogg','audio/flac'].includes(file.type)){notify('仅支持 PNG、JPEG、WebP、MP4、MP3、WAV、OGG 或 FLAC');return;}
  const destination=workingCid.current;
  try{const a=await upload(file);if(a&&workingCid.current===destination)add(a.mime.startsWith('audio/')?'audio':'asset',at,{assetId:a.id,title:a.name,fields:{media:a.mime.split('/')[0]}});}
  catch(e){notify(e.message);}
 }
 async function run(mode,chosen=selected){
  if(!cid||busyGuard.current||saveError)return;
  busyGuard.current=true;setBusy(true);
  try{
   const revision=dirty?await save():version;
   if(workingVersion.current!==revision||workingCid.current!==cid||gesture.current||
    (dirty&&!equal(optimistic.current.get(cid)?.document,working.current)))throw new Error('画布正在修改，请保存后再运行');
   const validatedSnapshot=working.current;
   const scope=mode==='selected'?chosen.filter(id=>generated(working.current.nodes.find(n=>n.id===id))):chosen;
   const options={version:revision,...(mode!=='all'?{nodeIds:scope}:{}),...(mode==='downstream'?{downstream:true}:{}),...(mode==='force'?{force:true}:{})};
   if(mode!=='all'&&!scope.length)throw new Error('请先选择运行节点');
   const preview=await api(`/canvases/${cid}/preview`,options);
   const count=preview.nodes?.length||0,cached=preview.cached?.length||0;
   if(!count||preview.cost===0){notify(cached?`已有 ${cached} 个可复用结果`:'没有需要运行的节点');return;}
   const notice=preview.referenceVideoModel?'本次包含原视频参考。对应节点使用 Seedance 2.5（'+preview.referenceResolutions.join(' / ')+'），会上传原片至兔子素材库审核，生成结束后申请删除临时副本。':'';
   if(!await confirmAction(notice+`提交 ${count} 个节点，复用 ${cached} 个结果，需要 ${preview.cost} 测试积分。模型将收到相关提示词及参考素材，上游实际费用未知。继续运行？`))return;
   if(!equal(working.current,validatedSnapshot)||workingCid.current!==cid||workingVersion.current!==revision||gesture.current)
    throw new Error('确认期间画布有修改，请重新预检');
   const request={...options,expectedCost:preview.cost},signature=JSON.stringify({cid,request});
   if(runAttempt.current?.signature!==signature)runAttempt.current={signature,key:uid()};
   await act(async()=>{
    const result=await api(`/canvases/${cid}/run`,request,'POST',runAttempt.current.key);
    submitted(cid,result);
    if(workingCid.current===cid&&working.current===validatedSnapshot){
     const targets=result.jobs.map(j=>j.params.nodeId);
     const related=new Set([...targets,...doc.edges.filter(e=>targets.includes(e.from)&&byId.get(e.to)?.type==='output').map(e=>e.to)]);
     fit(doc.nodes.filter(n=>related.has(n.id)||doc.edges.some(e=>e.from===n.id&&targets.includes(e.to))));
    }
    return result;
   });
   runAttempt.current=null;syncStatus();
  }catch(e){notify(e.message);}finally{busyGuard.current=false;setBusy(false);}
 }
 const byId=useMemo(()=>new Map(doc.nodes.map(n=>[n.id,n])),[doc.nodes]);
 const clipTargets=useMemo(()=>{
  const clips=new Set(assets.filter(a=>a.mime==='video/mp4').map(a=>a.id));
  const targets=new Set(doc.nodes.filter(n=>n.assetId&&(clips.has(n.assetId)||n.fields?.media==='video')).map(n=>n.id));
  for(const id of targets){
   if(generated(byId.get(id)))continue;
   for(const e of doc.edges)if(e.from===id)targets.add(e.to);
  }
  return targets;
 },[doc,assets,byId]);
 const latestByNode=useMemo(()=>{
  const map=new Map();
  for(const job of canvasJobs){
   const id=job.params.nodeId,previous=map.get(id);
   if(!previous||job.created_at>previous.created_at||job.created_at===previous.created_at&&job.updated_at>previous.updated_at)map.set(id,job);
  }
  return map;
 },[canvasJobs]);
 const selectedSet=new Set(selected),stale=new Set(status.stale||[]),paused=new Set(status.paused||[]);
 const {hidden}=scene;
 const left=-view.x/view.z-180,top=-view.y/view.z-H-180,right=(viewport.w-view.x)/view.z+180,bottom=(viewport.h-view.y)/view.z+180;
 const rendered=scene.nodes.filter(n=>!hidden.has(n.id)&&(gesture.current?.ids?.has(n.id)||n.x+nodeWidth(n)>=left&&n.x<=right&&n.y+nodeHeight(n)>=top&&n.y<=bottom));
 const runs=[...new Set(canvasJobs.map(j=>j.params.runId).filter(Boolean))].filter(id=>paused.has(id)||canvasJobs.some(j=>j.params.runId===id&&['queued','running','blocked'].includes(j.status)));
 const minimapBounds=bounds(scene.nodes),miniScale=Math.min(140/minimapBounds.w,75/minimapBounds.h);
 const outside=minimapBounds.x*view.z+view.x<0||minimapBounds.y*view.z+view.y<0||
  (minimapBounds.x+minimapBounds.w)*view.z+view.x>viewport.w||(minimapBounds.y+minimapBounds.h)*view.z+view.y>viewport.h;
 function minimapJump(e){
  const r=e.currentTarget.getBoundingClientRect();
  const x=minimapBounds.x+((e.clientX-r.left)*152/r.width-6)/miniScale,y=minimapBounds.y+((e.clientY-r.top)*87/r.height-6)/miniScale;
  setView(v=>({...v,x:viewport.w/2-x*v.z,y:viewport.h/2-y*v.z}));
 }
 function displayStatus(j){return j.model==='doubao-seedance-2-5-260628'&&j.status==='running'&&!j.upstream_id?'提交素材审核中':paused.has(j.params.runId)&&j.status==='queued'?'已暂停':j.status==='running'&&j.params.progress!=null?'生成中 '+j.params.progress+'%':STATUS[j.status]||j.status;}
 function pinFrame(frame){
  if(doc.nodes.length>=240||doc.edges.length>=600){notify('画布已达到节点或连线限制');return;}
  const id=uid();
  change({...doc,nodes:[...doc.nodes,{id,type:'output',x:frame.x,y:frame.y}],edges:[...doc.edges,{from:frame.inputs[0],to:id}]});
  setSelected([id]);
 }
 return <section className={`studio-canvas ${expanded?'sc-expanded':''}`} aria-label="无限画布">
  <header className="sc-bar">
   <div className="sc-heading"><Workflow size={20}/><h1>无限画布</h1></div>
   <select aria-label="选择画布" value={cid} onChange={e=>select(e.target.value)}>
    <option value="">空白画布</option>{canvases.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
   </select>
   <Tool label="新建画布" icon={Plus} disabled={!pid||busy} onClick={()=>create()}/>
   <details className="sc-menu"><summary title="工作流模板"><LayoutGrid size={16}/><span>模板</span><ChevronDown size={13}/></summary>
    <div>{templates.map(t=><button key={t.name} type="button" title={templateAvailability(t,muse,config)||t.name} disabled={busy}
     onClick={e=>{e.currentTarget.closest('details').open=false;create(t.name,skillDocument(t,config));}}>{t.name}</button>)}</div>
   </details>
   <div className="sc-bar-spacer"/>
      <Tool label={panelOpen?'关闭导演与分镜面板':'打开导演与分镜面板'} icon={Bot} aria-pressed={panelOpen} onClick={()=>setPanelOpen(!panelOpen)}>AI 导演</Tool>
   {cid&&<>
    <span className={`sc-save-label ${saveError?'sc-danger':''}`} role="status">{saveError?'保存失败':saving?'正在保存':dirty?'待保存':`已保存 · v${version}`}</span>
    <Tool label="保存画布" icon={Save} disabled={!dirty||saving} onClick={()=>save().catch(()=>{})}/>
    <details className="sc-menu" onToggle={async e=>{
     if(!e.currentTarget.open)return;
     setRevisions([]);
     try{const data=await api('/canvases/'+cid+'/history');if(workingCid.current===cid)setRevisions(data.revisions);}
     catch(err){notify(err.message);}
    }}><summary>版本 <ChevronDown size={13}/></summary>
     <div>{revisions.map(r=><button type="button" key={r.version} disabled={dirty||saving||r.version===version} onClick={async e=>{
      e.currentTarget.closest('details').open=false;
      const before=working.current;
      if(!await confirmAction('恢复到版本 '+r.version+' 并保存为新版本？当前的历史记录会保留。'))return;
      try{const prior=await api('/canvases/'+cid+'/history?version='+r.version);
       if(workingCid.current!==cid||before!==working.current)throw Error('画布已变化，请重新选择版本');
       change(prior.document);
      }catch(error){notify(error.message);}
     }}>v{r.version} · {new Date(r.created_at).toLocaleString()}</button>)}</div>
    </details>
    <details className="sc-menu"><summary title="执行范围"><ListTree size={16}/><ChevronDown size={13}/><span className="sc-sr">执行范围</span></summary>
     <div>
      <button type="button" disabled={!selected.length||busy||Boolean(saveError)} onClick={e=>{e.currentTarget.closest('details').open=false;run('selected');}}>运行选中生成节点</button>
      <button type="button" disabled={!selected.length||busy||Boolean(saveError)} onClick={e=>{e.currentTarget.closest('details').open=false;run('downstream');}}>运行选中及下游节点</button>
      <button type="button" disabled={!selected.length||busy||Boolean(saveError)} onClick={e=>{e.currentTarget.closest('details').open=false;run('force');}}>重新生成选中节点</button>
     </div>
    </details>
    <Tool label="运行画布" icon={Play} primary disabled={busy||Boolean(saveError)||!doc.nodes.some(generated)} onClick={()=>run('all')}>{busy?'检查中…':'运行'}</Tool>
   </>}
  </header>
  {saveError&&<div className="sc-warning" role="alert"><span>{saveError}</span>
   <Tool label="导出本地草稿" onClick={downloadDraft}>导出草稿</Tool><Tool label="重新载入服务器版本" onClick={reload}>重新载入</Tool>
  </div>}
  <div className="sc-workbench">
    <div className="sc-workspace">
     <div className="sc-tools">
      <div className="sc-palette">
       <Tool label="添加节点" icon={Plus} aria-expanded={palette} onClick={()=>setPalette(!palette)}>节点</Tool>
       {palette&&<div className="sc-palette-grid" aria-label="节点库">{Object.entries(TITLES).map(([type,label])=><button key={type} type="button" onClick={()=>add(type)}>{label}</button>)}</div>}
      </div>
      <Tool label="添加提示词" onClick={()=>add('prompt')}>提示词</Tool>
      <Tool label="添加图片生成节点" icon={ImageIcon} onClick={()=>add('image')}/>
      <Tool label="添加视频生成节点" icon={Video} onClick={()=>add('video')}/>
      <Tool label="上传参考素材" icon={Upload} onClick={()=>fileInput.current?.click()}/>
      <input type="file" aria-label="上传画布参考素材" hidden ref={fileInput} accept="image/png,image/jpeg,image/webp,video/mp4,audio/mpeg,audio/wav,audio/ogg,audio/flac" onChange={e=>{uploadReference(e.target.files[0]);e.target.value='';}}/>
      <span className="sc-divider"/>
      <Tool label="撤销" icon={Undo2} disabled={!history.current.past.length} onClick={()=>undo()}/>
      <Tool label="重做" icon={Redo2} disabled={!history.current.future.length} onClick={()=>undo(true)}/>
      <Tool label="复制选中节点" icon={Copy} disabled={!selected.length} onClick={copy}/>
      <Tool label="粘贴节点" icon={Clipboard} disabled={!clipboardReady} onClick={()=>paste()}/>
      <Tool label="分组选中节点" icon={Group} disabled={selected.length<2} onClick={group}/>
      <Tool label="删除选中节点" icon={Trash2} disabled={!selected.length} onClick={removeSelected}/>
      <Tool label="自动布局" icon={Workflow} disabled={!doc.nodes.length} onClick={()=>{const next=arrangeDocument(working.current,selected);change(next);fit(selected.length?next.nodes.filter(n=>selectedSet.has(n.id)):next.nodes,viewport,next);}}/>
      <div className="sc-bar-spacer"/>

      <Tool label={expanded?'退出沉浸模式':'沉浸模式'} icon={expanded?Minimize:Maximize} aria-pressed={expanded} onClick={()=>setExpanded(!expanded)}/>
     </div>
     <div className="sc-board" ref={board} tabIndex={0} aria-label="画布工作区" onKeyDown={onKeyboard}
      style={{backgroundSize:`${24*view.z}px ${24*view.z}px`,backgroundPosition:`${view.x}px ${view.y}px`}}
      onPointerDown={pointerStart} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd}
      onContextMenu={e=>{if(e.target instanceof Element&&e.target.closest('textarea,select,input,video,audio,a'))return;e.preventDefault();const p=point(e);setContext({location:world(p),x:Math.max(0,Math.min(viewport.w-172,p.x)),y:Math.max(0,Math.min(viewport.h-180,p.y))});}}
      onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();}}
      onDrop={e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();uploadReference(e.dataTransfer.files[0],world(point(e)));}}>
      {planning&&<LivePlan draft={draft} job={planning} labels={TITLES} doc={doc} viewport={viewport}/>}
      {!planning&&!doc.nodes.length&&<div className="sc-board-empty"><Workflow size={28}/><h2>空白画布</h2><p>拖入图片或视频，或告诉 AI 导演你想创作什么</p><div className="actions"><Tool label="添加第一个节点" icon={Plus} onClick={()=>setPalette(true)}>添加节点</Tool>{!cid&&<Tool label="使用起步模板" icon={Workflow} onClick={()=>create('从一个想法开始',starter)}>起步模板</Tool>}</div></div>}
      <div className="sc-world" style={{transform:`translate(${view.x}px,${view.y}px) scale(${view.z})`}}>
       <svg className="sc-lines" width="1" height="1" aria-label="节点连线">
        {scene.edges.map(e=>{
         const a=scene.byId.get(e.from),b=scene.byId.get(e.to);
         if(!a||!b||hidden.has(a.id)||hidden.has(b.id)||Math.max(a.x+nodeWidth(a),b.x)<left||Math.min(a.x,b.x)>right||Math.max(a.y,b.y)<top||Math.min(a.y,b.y)>bottom)return null;
         const x1=a.x+nodeWidth(a),x2=b.x,y1=a.y+30,y2=b.y+30,curve=Math.max(38,Math.abs(x2-x1)*.42);
         return <path className={(e.virtual?'sc-auto-line ':'')+(arrived.includes(e.to)||arrived.includes(e.from)?'sc-line-in':'')} key={e.from+'>'+e.to} d={`M ${x1} ${y1} C ${x1+curve} ${y1},${x2-curve} ${y2},${x2} ${y2}`}
          onPointerDown={event=>event.stopPropagation()}
          onClick={()=>!e.virtual&&change({...working.current,edges:working.current.edges.filter(x=>x.from!==e.from||x.to!==e.to)})}>
          <title>{`${a.title||TITLES[a.type]} → ${b.title||TITLES[b.type]} · 点击移除`}</title>
         </path>;
        })}
       </svg>
       {rendered.map(node=>{
        const job=latestByNode.get(node.id),outputs=node.inputs?.map(id=>byId.get(id));
        const title=node.title||(outputs?.length===1?(outputs[0].type==='video'?'视频结果':'图片结果'):TITLES[node.type])||node.type;
        const fresh=arrived.includes(node.id)||node.inputs?.some(id=>arrived.includes(id));
        const reference=assets.find(a=>a.id===node.assetId);
        return <article className={`sc-node sc-node-${node.type} ${outputs?'sc-output':''} ${fresh?'sc-arrival':''} ${selectedSet.has(node.id)?'sc-selected':''}`} key={node.id}
         style={{left:node.x,top:node.y,width:nodeWidth(node)}} aria-label={title}>
         {!node.virtual&&node.type!=='group'&&<>
          <button type="button" className="sc-port sc-port-in" aria-label={`连接到 ${node.title||TITLES[node.type]}`} title="连接输入" disabled={!linkFrom||linkFrom===node.id||node.locked} onClick={()=>connect(linkFrom,node.id)}/>
          <button type="button" className={`sc-port sc-port-out ${linkFrom===node.id?'sc-port-active':''}`} aria-label={`从 ${node.title||TITLES[node.type]} 连线`} title="连接输出" onClick={()=>setLinkFrom(linkFrom===node.id?'':node.id)}/>
         </>}
         {node.virtual&&<span className="sc-port sc-port-in"/>}
         <header onPointerDown={e=>{if(e.target instanceof Element&&e.target.closest('button'))return;e.stopPropagation();if(node.virtual){setSelected(node.inputs);return;}pointerStart(e,node);}} onPointerMove={e=>{e.stopPropagation();pointerMove(e);}} onPointerUp={e=>{e.stopPropagation();pointerEnd(e);}} onPointerCancel={e=>{e.stopPropagation();pointerEnd(e);}}>
           {outputs?outputs[0].type==='video'?<Video size={15}/>:<ImageIcon size={15}/>:generated(node)?<Sparkles size={15}/>:null}
          <strong title={title}>{title}</strong>
          {stale.has(node.id)&&<span className="sc-stale">待更新</span>}
          {node.virtual?<button type="button" title="固定为可拖动的结果节点" aria-label="固定结果节点" onClick={()=>pinFrame(node)}><Pin size={14}/></button>:node.locked?<small>已锁定</small>:<button type="button" aria-label="删除节点" title="删除节点" onClick={()=>{change({nodes:working.current.nodes.filter(n=>n.id!==node.id),edges:working.current.edges.filter(e=>e.from!==node.id&&e.to!==node.id)});setSelected(selected.filter(id=>id!==node.id));}}><X size={13}/></button>}
         </header>
         {outputs?<OutputFrame node={node} sources={outputs} latest={latestByNode} displayStatus={displayStatus}
          open={setViewer} busy={busy||Boolean(saveError)} run={id=>run('selected',[id])}
          resume={j=>action(()=>api('/jobs/'+j.id+'/resume',{}),'已恢复查询')}/>:<div className="sc-node-body">
          {sources(node)&&!['audio','asset'].includes(node.type)&&<textarea aria-label={node.type==='prompt'?'节点提示词':'节点内容'} value={node.text||''} placeholder={TITLES[node.type]||'内容'} readOnly={Boolean(node.locked)} maxLength={4000} onChange={e=>update(node.id,{text:e.target.value})}/>}
          {['asset','audio','character','costume','scene','prop','style','portrait','expression','reference'].includes(node.type)&&<>
           <select aria-label={node.type==='audio'?'节点音频':node.type==='asset'?'节点参考素材':'节点参考图'} value={node.assetId||''} disabled={Boolean(node.locked)} onChange={e=>update(node.id,{assetId:e.target.value,...(node.type==='asset'?{text:'',fields:{media:assets.find(a=>a.id===e.target.value)?.mime.split('/')[0]||'image'}}:{})})}>
            <option value="">{node.type==='audio'?'选择音频':node.type==='asset'?'选择参考素材':'选择参考图'}</option>
            {node.assetId&&!reference&&<option value={node.assetId}>已引用素材</option>}
            {assets.filter(a=>node.type==='audio'?a.mime.startsWith('audio/'):a.mime?.startsWith('image/')||node.type==='asset'&&a.mime==='video/mp4').map(a=><option value={a.id} key={a.id}>{a.name}</option>)}
           </select>
           {node.assetId&&<Media asset={reference||{mime:node.fields?.media==='video'?'video/mp4':node.type==='audio'||node.fields?.media==='audio'?'audio/mpeg':'image/png',name:'节点参考素材',downloadUrl:'/api/assets/'+encodeURIComponent(node.assetId)+'/file?download=1',url:`/api/assets/${encodeURIComponent(node.assetId)}/file`}}/>}
          </>}
          {node.type==='audio'&&reference&&<MediaCopyActions key={reference.id} asset={reference}/>}{['asset','audio'].includes(node.type)&&node.text&&<small>{node.text}</small>}
          {generated(node)&&<><GenerationOptions node={node} hasClip={clipTargets.has(node.id)} config={config} muse={muse} update={patch=>update(node.id,patch)}/><button type="button" className="sc-generate" disabled={busy||!!saveError||['queued','running','blocked','uncertain'].includes(job?.status)}
            onClick={()=>run(job?.status==='succeeded'?'force':'selected',[node.id])}><Play size={13}/>{job?.status==='succeeded'?'重新生成':job&&['queued','running','blocked','uncertain'].includes(job.status)?displayStatus(job):'运行节点'}</button></>}
          {node.type==='output'&&<small>连接图片或视频生成节点以显示结果</small>}
          {node.type==='group'&&<div className="sc-group-actions"><small>{members(node).filter(id=>byId.has(id)).length} 个节点</small>
           <Tool label={node.fields?.collapsed==='true'?'展开分组':'折叠分组'} icon={node.fields?.collapsed==='true'?Plus:Minus}
            onClick={()=>{const collapse=node.fields?.collapsed!=='true';update(node.id,{fields:{...node.fields,collapsed:String(collapse)}});if(collapse)setSelected([node.id]);}}/>
          </div>}
          {['review','timeline','export'].includes(node.type)&&<small>{node.text||node.fields?.status||TITLES[node.type]}</small>}
         </div>}
        </article>;
       })}
      </div>
      {marquee&&<div className="sc-marquee" style={{left:marquee.x,top:marquee.y,width:marquee.w,height:marquee.h}}/>}
      {doc.nodes.length>0&&outside&&<button type="button" className="sc-minimap" aria-label="画布小地图" title="小地图 · 点击定位" onClick={minimapJump}>
       <svg width="152" height="87" aria-hidden>
        {scene.nodes.map(n=><rect key={n.id} x={6+(n.x-minimapBounds.x)*miniScale} y={6+(n.y-minimapBounds.y)*miniScale} width={nodeWidth(n)*miniScale} height={nodeHeight(n)*miniScale} rx="1" className={selectedSet.has(n.id)?'sc-mini-selected':''}/>)}
        <rect className="sc-mini-viewport" x={6+(-view.x/view.z-minimapBounds.x)*miniScale} y={6+(-view.y/view.z-minimapBounds.y)*miniScale} width={viewport.w/view.z*miniScale} height={viewport.h/view.z*miniScale}/>
       </svg>
      </button>}
      {context&&<div className="sc-context" style={{left:context.x,top:context.y}}>
       <Tool label="在此添加提示词" onClick={()=>add('prompt',context.location)}>添加提示词</Tool>
       <Tool label="在此添加图片节点" icon={ImageIcon} onClick={()=>add('image',context.location)}>添加图片节点</Tool>
       <Tool label="在此添加视频节点" icon={Video} onClick={()=>add('video',context.location)}>添加视频节点</Tool>
       <Tool label="关闭菜单" icon={X} onClick={()=>setContext(null)}>关闭菜单</Tool>
      </div>}
     </div>
     <div className="sc-bottom-bar">
      <span>{doc.nodes.length} 节点 · {doc.edges.length} 连线{selected.length? ` · 已选 ${selected.length}`:''}</span>
      {linkFrom&&<span className="sc-link-state"><Link2 size={13}/> 选择连接目标</span>}
      <div className="sc-bar-spacer"/>
      <Tool label="缩小" icon={Minus} onClick={()=>scale(1/1.2)}/>
      <Tool label="重置缩放" onClick={()=>setView(v=>({...v,z:1}))}>{Math.round(view.z*100)}%</Tool>
      <Tool label="放大" icon={Plus} onClick={()=>scale(1.2)}/>
      <Tool label="定位选中节点" icon={Crosshair} disabled={!selected.length} onClick={()=>fit(doc.nodes.filter(n=>selectedSet.has(n.id)))}/>
      <Tool label="适配全部节点" icon={Scan} onClick={()=>fit()}/>
     </div>
    </div>
    <DirectorDock open={panelOpen} onClose={()=>setPanelOpen(false)}>{restore=>
     <StudioPanel {...ctx} {...{directorSession,cid,version,doc,change,selected,dirty,create,submitted,draft,restore,
      selectNode:id=>{restore();selectNode(id);},focusNodes:ids=>{restore();focusNodes(ids);},
      revertDirector,runNodes:ids=>run('selected',ids),muse,jobs:contextJobs}}/>
    }</DirectorDock>
   </div>
   {viewer&&<AssetViewer asset={viewer} close={()=>setViewer(null)}/>}
   {runs.length>0&&<div className="sc-run-strip" aria-label="工作流任务">
    {runs.map(runId=>{
     const current=canvasJobs.filter(j=>j.params.runId===runId),complete=current.filter(j=>['succeeded','failed','cancelled','uncertain'].includes(j.status)).length;
     const control=actionName=>action(async()=>{await api(`/canvases/${cid}/control`,{runId,action:actionName});await syncStatus();});
     return <div className="sc-run" key={runId}><span>工作流 {runId.slice(0,8)} · {complete}/{current.length}{paused.has(runId)?' · 已暂停':''}</span>
      <Tool label={paused.has(runId)?'恢复调度':'暂停调度'} onClick={()=>control(paused.has(runId)?'resume':'pause')}>{paused.has(runId)?'恢复调度':'暂停调度'}</Tool>
      <Tool label="取消未提交的任务" onClick={async()=>{if(await confirmAction('取消此工作流尚未提交的任务？已提交任务仍会继续。'))control('cancel');}}>取消排队</Tool>
     </div>;
    })}
   </div>}
 </section>;
}
