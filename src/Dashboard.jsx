import React,{useRef,useState} from 'react';
import {Aperture,ArrowRight,ArrowUpRight,Clapperboard,Clock3,Film,Folder,Image,Plus,Workflow} from 'lucide-react';
import SkillLibrary from './SkillLibrary.jsx';
import {startingCanvas} from './studio-launch.mjs';
import StudioAtmosphere from './StudioAtmosphere.jsx';
import './dashboard.css';

/** @type {[string,import('lucide-react').LucideIcon,string][]} */
const formats=[['story',Clapperboard,'分镜'],['image',Image,'图片'],['video',Film,'视频']];
const labels={story:'新分镜',image:'新图片画布',video:'新视频画布'};
const date=new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',timeZone:'Asia/Shanghai'});

function CanvasPoster({canvas}){
 const {nodes,edges}=canvas.document;
 const sample=nodes.slice(0,24),earliest=sample.length?Math.min(...sample.map(n=>n.x)):0,top=sample.length?Math.min(...sample.map(n=>n.y)):0;
 const spanX=Math.max(130,...sample.map(n=>n.x-earliest+240)),spanY=Math.max(95,...sample.map(n=>n.y-top+170));
 const scale=Math.min(258/spanX,116/spanY);
 const coords=new Map(sample.map(n=>[n.id,{x:22+(n.x-earliest)*scale,y:16+(n.y-top)*scale}]));
 return <svg className="canvas-poster" viewBox="0 0 305 150" aria-hidden="true">
  {edges.filter(e=>coords.has(e.from)&&coords.has(e.to)).map(({from,to})=>{
   const a=coords.get(from),b=coords.get(to),ax=a.x+232*scale,ay=a.y+50*scale,by=b.y+50*scale;
   const d=Math.max(12,Math.abs(b.x-ax)*.45);
   return <path key={from+'>'+to} d={`M${ax} ${ay} C${ax+d} ${ay} ${b.x-d} ${by} ${b.x} ${by}`}/>;
  })}
  {sample.map(n=>{
   const {x,y}=coords.get(n.id),w=Math.max(7,232*scale),h=Math.max(5,132*scale);
   return <g key={n.id} data-type={n.type}><rect x={x} y={y} width={w} height={h} rx={2}/><path d={`M${x+w*.15} ${y+h*.32}h${w*.6}m${-w*.6} ${h*.27}h${w*.4}`}/></g>;
  })}
 </svg>;
}

export default function Dashboard({state,pid,config,assets,upload,jobs,openCanvas,setActive,setReference,setPid,act,api,ask,confirmAction}){
 const [brief,setBrief]=useState(''),[mode,setMode]=useState('story'),[busy,setBusy]=useState(false);
 const [archived,setArchived]=useState(false),[allCanvases,setAllCanvases]=useState(false);
 const lock=useRef(false);
 const project=state.projects.find(p=>p.id===pid);
 const canvases=state.canvases.filter(c=>c.project_id===pid);
 const running=jobs.filter(j=>['queued','running'].includes(j.status));
 async function create(name,document){
  if(lock.current)return;
  lock.current=true;setBusy(true);
  try{
   let id=pid;
   if(!id){
    const projectName=await ask('项目名称','我的影视项目');
    if(!projectName)return;
    id=(await act(()=>api('/projects',{name:projectName}))).id;
   }
   const canvas=await act(()=>api('/canvases',{projectId:id,name,document}));
   openCanvas(id,canvas.id);return canvas;
  }finally{lock.current=false;setBusy(false);}
 }
 return <div className="dashboard studio-desk">
  <section className="desk-hero" aria-label="开始创作">
   <img className="desk-hero-photo" src="/studio/night-sky.jpg" alt="" fetchPriority="high"/>
   <StudioAtmosphere/>
   <div className="desk-hero-work">
    <div className="desk-kicker"><span>01</span> 创作工作台 <b>STUDIO</b></div>
    <h1>从灵感到第一镜。</h1>
    <form className="desk-composer" onSubmit={e=>{e.preventDefault();const value=brief.trim();create(value.split(/\r?\n/)[0].slice(0,30)||labels[mode],startingCanvas(mode,value)).catch(()=>{});}}>
     <label className="sr-only" htmlFor="dashboard-idea">创意简述</label>
     <textarea id="dashboard-idea" rows={2} maxLength={4000} value={brief} onChange={e=>setBrief(e.target.value)} placeholder="写下你的故事、画面或镜头…" onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/>
     <div className="desk-compose-tools"><div role="group" aria-label="创作类型">{formats.map(([id,Icon,name])=><button key={id} type="button" aria-pressed={mode===id} onClick={()=>setMode(id)}><Icon size={15}/>{name}</button>)}</div>
      <button className="desk-start" type="submit" disabled={busy}>{busy?'创建中…':'创建画布'}<ArrowUpRight size={17}/></button>
     </div>
    </form>
   </div>
   <span className="desk-hero-credit"><Aperture size={14}/> FRAME 001 <i/> 银河远景</span>
  </section>
  <SkillLibrary needsProject={!pid} key={pid} {...{config,assets,upload,create,busy}}/>
  <section className="desk-section">
   <div className="desk-heading"><div><span>当前项目</span><h2>{project?.name||'我的画布'}</h2></div><div className="desk-actions">
    {canvases.length>4&&<button className="desk-quiet" aria-expanded={allCanvases} onClick={()=>setAllCanvases(!allCanvases)}>{allCanvases?'收起':'全部画布'}</button>}
    <button className="desk-quiet" disabled={busy} onClick={()=>create('未命名画布',{nodes:[],edges:[]}).catch(()=>{})}><Plus size={16}/>空白画布</button></div></div>
   {running.length>0&&<button className="desk-progress" onClick={()=>setActive('创作历史')}><Clock3 size={15}/>{running.length} 个创作任务进行中<ArrowRight size={15}/></button>}
   {canvases.length?<div className="desk-grid">{(allCanvases?canvases:canvases.slice(0,4)).map(canvas=><button type="button" className="desk-card" key={canvas.id} onClick={()=>openCanvas(canvas.project_id,canvas.id)}>
    <div className="desk-poster"><CanvasPoster canvas={canvas}/><span className="poster-counter"><Workflow size={13}/>{canvas.document.nodes.length} 节点</span></div>
    <div className="desk-caption"><div><strong>{canvas.name}</strong><small>{date.format(new Date(canvas.updated_at))} · v{canvas.version}</small></div><ArrowUpRight size={16}/></div>
   </button>)}</div>:<div className="desk-empty"><Workflow size={22}/><span>这个项目还没有画布</span></div>}
  </section>
  {assets.length>0&&<section className="desk-section">
   <div className="desk-heading"><div><span>PROJECT MEDIA</span><h2>项目素材</h2></div><button className="desk-quiet" onClick={()=>setActive('资产库')}>资产库 <ArrowRight size={15}/></button></div>
   <div className="desk-grid">{assets.slice(0,4).map(asset=><article className="desk-card" key={asset.id}><div className="desk-poster">{asset.mime.startsWith('audio/')?<audio controls src={asset.url}/>:asset.mime.startsWith('video/')?<video controls preload="none" src={asset.url}/>:<img loading="lazy" src={asset.url} alt={asset.name}/>}</div><div className="desk-caption"><div><strong>{asset.name}</strong><small>{asset.mime.startsWith('audio/')?'音频':asset.mime.startsWith('video/')?'视频':'图片'}</small></div>{asset.mime.startsWith('image/')&&<button className="desk-quiet" aria-label={'用作参考图 '+asset.name} title="用作参考图" onClick={()=>{setReference(asset.id);setActive('AI 图片');}}><ArrowUpRight size={16}/></button>}</div></article>)}</div>
  </section>}
  <section className="desk-section">
   <div className="desk-heading"><div><span>PROJECTS</span><h2>项目管理</h2></div><button className="desk-quiet" aria-pressed={archived} onClick={()=>setArchived(!archived)}>{archived?'进行中项目':'归档项目'}</button></div>
   <div className="desk-projects">{state.projects.filter(p=>Boolean(p.archived)===archived).map(p=><div className="desk-project" key={p.id}>
    <button type="button" className="desk-project-open" aria-current={p.id===pid?'true':undefined} disabled={archived} onClick={()=>{setPid(p.id);setAllCanvases(false);}}><Folder size={16}/><span>{p.name}</span></button>
    <div className="desk-actions"><button className="desk-quiet" aria-label={'重命名 '+p.name} onClick={async()=>{const name=await ask('项目新名称',p.name);if(name)await act(()=>api('/projects/'+p.id,{name},'PATCH')).catch(()=>{});}}>重命名</button>
     <button className="desk-quiet" aria-label={(archived?'恢复 ':'归档 ')+p.name} onClick={async()=>{if(!archived&&!await confirmAction('归档项目「'+p.name+'」？'))return;await act(()=>api('/projects/'+p.id,{archived:!archived},'PATCH')).catch(()=>{});}}>{archived?'恢复':'归档'}</button></div>
   </div>)}
   {!state.projects.some(p=>Boolean(p.archived)===archived)&&<div className="desk-empty">{archived?'暂无归档项目':'暂无进行中项目'}</div>}</div>
  </section>
 </div>;
}
