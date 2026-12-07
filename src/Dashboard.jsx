import React,{useState} from 'react';
import {ArrowUpRight,ArrowRight,Plus,Image as ImageIcon,Video,Workflow,Bot,Package,Folder,MoreHorizontal,Download,Clock,Check} from 'lucide-react';
import './dashboard.css';

const tools=[
 ['AI 图片',ImageIcon,'把想象变成画面','image'],
 ['AI 视频',Video,'让故事动起来','video'],
 ['无限画布',Workflow,'连起你的创作流程','canvas'],
 ['创作 Agent',Bot,'一起完善一个想法','agent'],
 ['商品工作室',Package,'为商品搭建新场景','product']
];
export default function Dashboard({state,assets,jobs,pid,setPid,setActive,setReference,action,act,notify,api,ask,confirmAction}){
 const [brief,setBrief]=useState(''),[mode,setMode]=useState('AI 图片'),[showArchived,setShowArchived]=useState(false);
 const project=state.projects.find(p=>p.id===pid),works=assets.slice(0,8),running=jobs.filter(j=>['queued','running'].includes(j.status));
 const projects=state.projects.filter(p=>Boolean(p.archived)===showArchived);
 async function start(e){e.preventDefault();if(!pid){notify('先创建一个项目，再开始创作');return;}
  if(brief.trim()){
   const key=`muse:creator:${state.user.id}:${pid}:${mode}`;let saved={};try{saved=JSON.parse(sessionStorage.getItem(key))||{};}catch{}
   if(saved.text?.trim()&&saved.text!==brief&&!await confirmAction('用这个想法替换已有的创作草稿？'))return;
   try{sessionStorage.setItem(key,JSON.stringify({...saved,text:brief}));}catch{notify('浏览器无法保存草稿，请进入创作页后填写');return;}
  }setActive(mode);
 }
 async function newProject(){const name=await ask('项目名称');if(!name)return;try{const p=await act(()=>api('/projects',{name}),'项目已创建');setPid(p.id);}catch{}}
 return <div className="dashboard">
  <section className="dashboard-welcome">
   <div className="welcome-line"><span><i/>你的创作空间</span><span>{state.user.username}，欢迎回来</span></div>
   <h1>今天，想创造点什么<span>？</span></h1><p>从一个想法开始，让作品慢慢成形。</p>
   <form className="dashboard-brief" onSubmit={start}>
    <label className="sr-only" htmlFor="dashboard-idea">写下你的创作灵感</label>
    <textarea id="dashboard-idea" maxLength={4000} value={brief} onChange={e=>setBrief(e.target.value)} placeholder="一张新画面、一段小故事，或一个还没成形的想法…" onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();e.currentTarget.form.requestSubmit();}}}/>
    <div className="brief-bottom"><div className="brief-modes">{tools.filter(([name])=>['AI 图片','AI 视频','创作 Agent'].includes(name)).map(([name,Icon])=><button key={name} type="button" aria-pressed={mode===name} onClick={()=>setMode(name)}><Icon size={14}/><span>{name==='创作 Agent'?'创作计划':name.slice(3)}</span></button>)}</div><button className="brief-start" disabled={!pid} type="submit">开始创作<ArrowUpRight size={16}/></button></div>
   </form>
   <div className="brief-context"><Folder size={12}/><span>{project?.name||'先创建一个项目'}</span><span>进入创作页后确认参数与预算</span></div>
  </section>
  <section className="dashboard-tools" aria-label="创作工具">{tools.map(([name,Icon,desc,type])=><button key={name} className={'dashboard-tool tool-'+type} onClick={()=>setActive(name)}><div className="tool-illustration" aria-hidden="true"><span/><span/><Icon size={28} strokeWidth={1.3}/></div><div className="tool-label"><strong>{name}</strong><ArrowUpRight size={14}/></div><p>{desc}</p></button>)}</section>
  <section className="dashboard-works"><div className="dashboard-section-heading"><div><h2>最近作品</h2><span>当前项目的灵感与成果</span></div><button className="quiet-button" onClick={()=>setActive('资产库')}>全部作品<ArrowUpRight size={14}/></button></div>
   {!!running.length&&<button className="dashboard-progress" onClick={()=>setActive('创作历史')}><Clock size={15}/><span>{running.length} 个创作正在进行，完成后会自动出现在这里</span><ArrowRight size={14}/></button>}
   {works.length?<div className="dashboard-gallery">{works.map(a=><article className="work-card" key={a.id}><div className="work-cover">{a.mime.startsWith('video/')?<video controls preload="metadata" src={a.url}/>:<img loading="lazy" src={a.url} alt={a.name}/>}<span className="work-kind">{a.mime.startsWith('video/')?'视频':a.job_id?'图片':'参考图'}</span></div><div className="work-caption"><h3 title={a.name}>{a.name}</h3><div><time>{new Date(a.created_at).toLocaleDateString('zh-CN',{month:'long',day:'numeric'})}</time><a href={a.downloadUrl} download aria-label={'下载：'+a.name}><Download size={14}/></a>{a.mime.startsWith('image/')&&<button aria-label={'以此图创作：'+a.name} title="以此图创作" onClick={()=>{setReference(a.id);setActive('AI 图片');}}><ArrowUpRight size={15}/></button>}</div></div></article>)}</div>:<div className="dashboard-empty"><ImageIcon size={26} strokeWidth={1}/><div><h3>这里将收藏你的第一件作品</h3><p>写下想法，或上传一张参考图开始。</p></div><button className="quiet-button" onClick={()=>setActive('AI 图片')}>去创作<ArrowUpRight size={14}/></button></div>}
  </section>
  <section className="dashboard-projects"><div className="dashboard-section-heading"><div><h2>我的项目</h2><span>{projects.length} 个{showArchived?'已归档':'进行中'}的项目</span></div><div className="project-heading-actions"><button className="quiet-button" onClick={()=>setShowArchived(!showArchived)}>{showArchived?'返回进行中':'已归档'}</button><button className="quiet-button" onClick={newProject}><Plus size={14}/>新建项目</button></div></div><div className="dashboard-project-grid">{projects.map(p=><article className={'dashboard-project '+(p.id===pid?'current':'')} key={p.id}><button className="project-open" disabled={!!p.archived} onClick={()=>setPid(p.id)}><span className="project-folder"><Folder size={21} strokeWidth={1.5}/></span><span><strong>{p.name}</strong><small>{p.id===pid?<><Check size={11}/>当前项目</>:p.archived?'已归档':'点击进入项目'}</small></span></button><details className="project-menu"><summary aria-label={'管理项目：'+p.name}><MoreHorizontal size={17}/></summary><div><button onClick={async()=>{const name=await ask('项目新名称',p.name);if(name)action(()=>api('/projects/'+p.id,{name},'PATCH'));}}>重命名</button><button onClick={()=>action(()=>api('/projects/'+p.id,{archived:!p.archived},'PATCH'))}>{p.archived?'恢复项目':'归档项目'}</button></div></details></article>)}{!projects.length&&<div className="project-empty">{showArchived?'暂无归档项目':'创建一个项目，整理你的作品。'}</div>}</div></section>
 </div>
}
