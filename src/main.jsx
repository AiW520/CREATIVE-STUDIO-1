import React,{useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {PanelLeftOpen,PanelLeftClose,LayoutDashboard,Image as ImageIcon,Video,Workflow,Bot,Package,Library,History,CreditCard,Settings,Plus,ArrowUpRight,LogOut,Download,RefreshCw} from 'lucide-react';
import './styles.css';
import Creator from './Creator.jsx';
import MuseSettings from './MuseSettings.jsx';
import StudioCanvas from './StudioCanvas.jsx';
import Dashboard from './Dashboard.jsx';
import StudioAtmosphere from './StudioAtmosphere.jsx';
import StudioBrand from './StudioBrand.jsx';
import {MediaCopyActions,AssetViewer} from './CanvasOutput.jsx';
import './studio-theme.css';
import {AgentWorkspace} from './AgentWorkspace.jsx';
import './workspace.css';
const uid=()=>{const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;return Array.from(b,(n,i)=>([4,6,8,10].includes(i)?'-':'')+n.toString(16).padStart(2,'0')).join('');};
let openDialog;
const ask=(message,value='')=>new Promise(resolve=>openDialog({message,value,resolve,confirmation:false}));
const confirmAction=message=>new Promise(resolve=>openDialog({message,resolve,confirmation:true}));
function DialogHost(){const [dialog,setDialog]=useState(null);const lastFocus=useRef(null);openDialog=d=>{lastFocus.current=document.activeElement;setDialog(d);};function close(value){const d=dialog;setDialog(null);d.resolve(value);lastFocus.current?.focus();}if(!dialog)return null;return <div className="dialog-backdrop" role="presentation"><form className="app-dialog" role="dialog" aria-modal="true" aria-label={dialog.message} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();close(dialog.confirmation?false:null);}if(e.key==='Tab'){const items=[...e.currentTarget.querySelectorAll('input,button')].filter(el=>el instanceof HTMLElement);if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0]?.focus();}}}} onSubmit={e=>{e.preventDefault();close(dialog.confirmation?true:new FormData(e.currentTarget).get('value'));}}><h2>{dialog.message}</h2>{!dialog.confirmation&&<input aria-label={dialog.message} key={dialog.message} name="value" defaultValue={dialog.value} autoFocus required maxLength={300}/>}<div className="dialog-actions"><button type="button" className="secondary-btn" onClick={()=>close(dialog.confirmation?false:null)}>取消</button><button autoFocus={dialog.confirmation} type="submit" className="generate-btn">确认</button></div></form></div>}
/** @type {[string,import('lucide-react').LucideIcon][]} */
const nav=[['工作台',LayoutDashboard],['AI 图片',ImageIcon],['AI 视频',Video],['无限画布',Workflow],['创作 Agent',Bot],['商品工作室',Package],['资产库',Library],['创作历史',History],['积分与账单',CreditCard],['设置',Settings]];
const labels={blocked:'等待上游结果',stale:'待更新',queued:'排队中',running:'生成中',succeeded:'已完成',failed:'失败 · 已退回',cancelled:'已取消',uncertain:'待核对 · 保留冻结'};
const types={image:'图片',video:'视频',agent:'Agent'};
const money={grant:'发放',hold:'冻结',capture:'扣减',release:'退回'};
const planSummary=result=>{try{return JSON.parse(result.text.replace(/^```(?:json)?\s*|\s*```$/g,'')).summary||'图片创作计划';}catch{return result.text;}};
const date=s=>new Date(s).toLocaleString('zh-CN');
async function api(path,body,method='POST',key){const r=await fetch('/api'+path,{method:body===undefined?'GET':method,headers:{'content-type':'application/json','X-Muse-Request':'1',...(key?{'Idempotency-Key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await r.json();if(!r.ok)throw Object.assign(new Error(data.error?.message||'请求失败'),{status:r.status});return data;}
const Button=({children,onClick=undefined,disabled=false,primary=false,...props})=><button className={primary?'generate-btn':'secondary-btn'} onClick={onClick} disabled={disabled} {...props}>{children}</button>;
const Empty=({children='还没有内容，从一次创作开始。'})=><div className="empty-result compact"><ImageIcon size={30}/><p>{children}</p></div>;
const Title=({name,desc})=><div className="page-title"><div><h1>{name}</h1><p>{desc}</p></div></div>;
function Login({onLogin,notify}){const [register,setRegister]=useState(false),[options,setOptions]=useState({registration:false,signupCredits:0}),[busy,setBusy]=useState(false);useEffect(()=>{api('/auth/options').then(setOptions).catch(e=>notify(e.message));},[]);return <div className="login-shell studio-login studio-screening"><StudioAtmosphere/><div className="login-intro"><StudioBrand/><div className="screening-title"><span>MUSE / AFTER DARK</span><h1>MUSE<br/><em>Studio.</em></h1><p>影视创作工作台</p></div><div className="screening-caption"><span>01</span> 银河 · 雪山远景</div></div><form className="login-card" onSubmit={async e=>{e.preventDefault();setBusy(true);const b=Object.fromEntries(new FormData(e.currentTarget));try{await api('/auth/'+(register?'register':'login'),b);await onLogin();}catch(e){notify(e.message);}finally{setBusy(false);}}}><div className="login-kicker">{register?"CREATE ACCOUNT":"STUDIO ACCESS"}</div><h2>{register?'创建你的工作区':'欢迎回来'}</h2><p>{register?`注册赠送 ${options.signupCredits??100} 测试积分，不涉及收款。`:'登录后继续你的创作。'}</p><label>账号<input required name="username" minLength={2} maxLength={32} pattern="[A-Za-z0-9_-]+" autoComplete="username" placeholder="字母、数字、下划线"/></label><label>密码<input required type="password" name="password" minLength={register?10:1} maxLength={128} autoComplete={register?'new-password':'current-password'} placeholder={register?'至少 10 位':'请输入密码'}/></label><Button primary disabled={busy}>{busy?'正在处理…':register?'注册并领取积分':'登录工作区'}<ArrowUpRight size={17}/></Button>{options.registration&&<button type="button" className="text-button" onClick={()=>setRegister(!register)}>{register?'已有账号，去登录':'还没有账号？免费注册'}</button>}<small>测试版 · 请勿将测试积分视为现金余额。</small></form></div>}
function App(){const [state,setState]=useState(null),[config,setConfig]=useState(null),[loading,setLoading]=useState(true),[active,setActive]=useState('工作台'),[pid,setPid]=useState(''),[toast,setToast]=useState(''),[reference,setReference]=useState(''),[pending,setPending]=useState(0);const toastTimer=useRef(null);const notify=message=>{setToast(message);clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),6500);};
 const [compact,setCompact]=useState(()=>{try{return localStorage.getItem('muse:canvas-nav')!=='open';}catch{return true;}});
 const canvasMode=active==='无限画布';
 const [rail,setRail]=useState(()=>{try{return localStorage.getItem('muse:compact')==='1';}catch{return false;}});
 const collapsed=canvasMode?compact:rail;
 const main=useRef(null);
 useEffect(()=>{main.current?.scrollTo(0,0);},[active,pid]);

 const [preferredCanvas,setPreferredCanvas]=useState('');
 function openCanvas(projectId,id=''){
  if(canvasMode&&!id&&pid===projectId)return;
  setPid(projectId);setPreferredCanvas(id);setActive('无限画布');
 }
 function toggleNav(){
  if(!canvasMode){setRail(!rail);try{localStorage.setItem('muse:compact',rail?'0':'1');}catch{}return;}
  try{localStorage.setItem('muse:canvas-nav',compact?'open':'compact');}catch{}
  setCompact(!compact);
 }
 const refresh=async()=>{try{const [s,c]=await Promise.all([api('/state'),api('/config')]);setState(s);setConfig(c);setPid(old=>s.projects.some(p=>p.id===old&&!p.archived)?old:s.projects.find(p=>!p.archived)?.id||'');}catch(e){if(e.status===401)setState(null);else throw e;}finally{setLoading(false);}};
 useEffect(()=>{refresh().catch(e=>notify(e.message));},[]);
 useEffect(()=>{if(!state?.jobs.some(j=>['queued','running'].includes(j.status)))return;const t=setInterval(()=>refresh().catch(e=>notify(e.message)),canvasMode?10000:2500);return()=>clearInterval(t);},[canvasMode,state?.jobs.some(j=>['queued','running'].includes(j.status))]);
 async function act(fn,message){setPending(n=>n+1);try{const result=await fn();await refresh();if(message)notify(message);return result;}catch(e){notify(e.message);if(e.status===401)setState(null);throw e;}finally{setPending(n=>n-1);}}
 const action=(fn,message)=>act(fn,message).catch(()=>{});
 async function upload(file){if(!file)return;if(!pid)throw new Error('请先创建项目');if(file.size>20*1024*1024){notify('素材不能超过 20 MB');throw new Error('素材不能超过 20 MB');}const kind=file.type==='video/mp4'?'video':file.type.startsWith('audio/')?'audio':'image';const b64=await new Promise((yes,no)=>{const r=new FileReader();r.onload=()=>yes(String(r.result).split(',')[1]);r.onerror=no;r.readAsDataURL(file);});return act(()=>api('/assets',{projectId:pid,name:file.name,data:b64,kind}),'素材已保存');}
 if(loading)return <div className="loading">正在打开工作区…</div>;
 if(!state)return <><Login onLogin={refresh} notify={notify}/>{toast&&<div role="alert" className="toast">{toast}</div>}</>;
 async function sendToCanvas(asset){
  if(!pid||pending)return;
  const node={id:uid(),type:asset.mime.startsWith('audio/')?'audio':'asset',assetId:asset.id,title:asset.mime==='video/mp4'?'视频参考':asset.mime.startsWith('audio/')?'音频参考':'图片参考',x:48,y:48,fields:{media:asset.mime.split('/')[0]}};
  const canvas=await action(()=>api('/canvases',{projectId:pid,name:asset.name.slice(0,36),document:{nodes:[node],edges:[]}}),null);
  if(canvas)openCanvas(pid,canvas.id);
 }
 const assets=state.assets.filter(a=>a.project_id===pid&&!a.deleted),jobs=state.jobs.filter(j=>j.project_id===pid),ctx={state,config,pid,assets,jobs,sendToCanvas,act,action,notify,upload,pending,reference,setReference,setActive,setPid,refresh,openCanvas};
 return <div className={'shell'+(canvasMode?' canvas-mode':'')+(collapsed?' canvas-nav-compact':'')+(active==='工作台'?' studio-home':'')}><aside id="main-nav" className="sidebar" ><StudioBrand/><div className="workspace-label">创作空间</div><div className="nav-list">{nav.map(([name,Icon],index)=><React.Fragment key={name}>{index===6&&<div className="nav-group">项目管理</div>}<button title={name} aria-label={name} key={name} aria-current={name===active?'page':undefined} className={'nav-item '+(name===active?'selected':'')} onClick={()=>name==='无限画布'?openCanvas(pid):setActive(name)}><Icon size={17}/><span>{name}</span></button></React.Fragment>)}</div><div className="sidebar-bottom"><div className="profile"><div className="avatar">{state.user.username[0].toUpperCase()}</div><div><div className="profile-name">{state.user.username}</div><div className="profile-role">{state.user.role==='admin'?'管理员':state.user.role==='operator'?'运营':'个人工作区'}</div></div></div><div className="credits"><div><span>可用测试积分</span><strong>{state.user.credits-state.user.held}</strong></div><small>冻结 {state.user.held} · 总额 {state.user.credits}</small><button onClick={()=>setActive('积分与账单')}>查看账本 <ArrowUpRight size={13}/></button></div></div></aside><main ref={main} className="main"><header className="topbar">
 <button className="icon-btn nav-switch" title={collapsed?'展开左侧导航':'收起左侧导航'} aria-label={collapsed?'展开左侧导航':'收起左侧导航'} aria-expanded={!collapsed} aria-controls="main-nav" onClick={toggleNav}>
  {collapsed?<PanelLeftOpen size={18}/>:<PanelLeftClose size={18}/>}
 </button><div className="crumb">工作区 / <strong>{active}</strong></div><div className="top-actions"><select aria-label="当前项目" value={pid} onChange={e=>{setPreferredCanvas('');setPid(e.target.value);}}>{state.projects.filter(p=>!p.archived).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><button title="新建项目" className="icon-btn" onClick={async()=>{const name=await ask('项目名称');if(name)action(async()=>{const created=await api('/projects',{name});setPreferredCanvas('');setPid(created.id);},'已切换至新项目');}}><Plus size={18}/></button><button title="刷新" className="icon-btn" onClick={()=>action(refresh)}><RefreshCw size={16}/></button><button title="退出登录" className="icon-btn" onClick={()=>action(()=>api('/auth/logout',{}))}><LogOut size={16}/></button></div></header><div className={'content '+(nav.slice(1,6).some(([name])=>name===active)?'creative-content':active==='工作台'?'dashboard-content':'')}>
 {active==='工作台'?<Dashboard key={pid} {...ctx} api={api} ask={ask} confirmAction={confirmAction}/>:active==='创作 Agent'?<AgentWorkspace key={pid} {...ctx} {...{api,uid,confirmAction,planSummary}}/>:['AI 图片','AI 视频','商品工作室'].includes(active)?<Creator key={active+pid} {...ctx} mode={active} api={api} uid={uid} confirmAction={confirmAction} planSummary={planSummary}/>:active==='资产库'?<Assets key={pid} {...ctx}/>:active==='创作历史'?<HistoryPage key={pid} {...ctx}/>:active==='积分与账单'?<Billing {...ctx}/>:active==='无限画布'?<StudioCanvas key={pid+':'+preferredCanvas} initialCanvasId={preferredCanvas} onCanvasSaved={c=>setState(s=>s&&({...s,canvases:s.canvases.map(old=>old.id===c.id&&old.version<c.version?c:old)}))} {...ctx} {...{api,uid,ask,confirmAction}}/>:<SettingsPage {...ctx}/>}
 <footer><span>MUSE · Creative Studio</span><span>测试积分 · 不支持现金充值</span><span className="footer-right">{config.version} / {state.user.username}</span></footer></div></main>{toast&&<div className="toast" role="alert">{toast}</div>}</div>;
}
function JobList({list,updateJob,setReference,setActive,openCanvas,pid,sendToCanvas}){
 if(!list.length)return <Empty>没有匹配的任务，请切换筛选条件或开始创作。</Empty>;
 return <div className="task-list">{list.map(j=><article className="job" key={j.id}>
  <div className="task-row">
   <strong>{j.params?.director?'画布导演':types[j.kind]} · {j.model}</strong>
   <span className={'task-status '+j.status}>{labels[j.status]||j.status}</span>
  </div>
  <small>{date(j.created_at)} · {j.cost} 测试积分</small>
  {j.prompt.length>86?<details className="task-prompt"><summary>{j.prompt.slice(0,86)}… <span>展开全文</span></summary><p>{j.prompt}</p></details>:<p className="task-prompt">{j.prompt}</p>}
  {j.error&&<p className="task-error">{j.error}</p>}
  {j.assets?.map(a=><div className="job-media" key={a.id}>
   {a.mime.startsWith('audio/')?<audio controls src={a.url}/>:a.mime.startsWith('video/')?<video controls preload="metadata" src={a.url}/>:<img src={a.url} alt={a.name} loading="lazy"/>}
   <div className="actions">
    <a className="secondary-btn" href={a.downloadUrl} download><Download size={14}/>下载</a><MediaCopyActions asset={a}/>
    {a.mime.startsWith('image/')&&<Button onClick={()=>{setReference(a.id);setActive('AI 图片');}}>用作参考图</Button>}
    <Button onClick={()=>sendToCanvas(a)}>送入新画布</Button>
   </div>
  </div>)}
  <div className="actions">
   {j.params?.canvasId&&<Button onClick={()=>openCanvas(pid,j.params.canvasId)}>返回画布</Button>}
   {j.canCancel&&<Button onClick={()=>updateJob(j.id,'cancel').catch(()=>{})}>取消排队</Button>}
   {j.canResume&&<Button onClick={()=>updateJob(j.id,'resume').catch(()=>{})}>恢复结果查询</Button>}
  </div>
 </article>)}</div>;
}
// Snapshots contain 200 assets or 100 jobs/ledger rows. Later API pages contain 100 rows.
function usePages(ctx,resource){
 const head=ctx.state[resource],limit=resource==='assets'?200:100;
 const [more,setMore]=useState([]),[end,setEnd]=useState(false),[loading,setLoading]=useState(false);
 const previous=useRef(head);
 const ids=new Set(head.map(row=>row.id));
 const older=more.filter(row=>!ids.has(row.id));
 const all=[...head,...older];
 useEffect(()=>{
  const last=previous.current;
  previous.current=head;
  if(!more.length||last[0]?.id===head[0]?.id)return;
  // When a new record arrives, retain the rows displaced from the first page.
  const displaced=last.filter(row=>!ids.has(row.id));
  if(displaced.length)setMore(rows=>[...new Map([...displaced,...rows].map(row=>[row.id,row])).values()]);
 },[head]);
 async function load(){
  if(loading)return;
  setLoading(true);
  try{
   const rows=await api('/'+resource+'?offset='+all.length);
   setMore(items=>[...new Map([...items,...rows].map(row=>[row.id,row])).values()]);
   setEnd(rows.length<100);
  }catch(e){ctx.notify(e.message);}
  finally{setLoading(false);}
 }
 const label={assets:'资产',jobs:'任务',ledger:'账本'}[resource];
 const next=!end&&head.length>=limit&&<Button onClick={load} disabled={loading}>{loading?'正在加载…':'加载更多'+label}</Button>;
 return {all,older,setMore,next};
}
function Assets(ctx){
 const [kind,setKind]=useState('all'),[query,setQuery]=useState(''),[trash,setTrash]=useState(false);
 const [preview,showPreview]=useState(null);
 const {all,setMore,next}=usePages(ctx,'assets');
const filtered=all.filter(a=>a.project_id===ctx.pid&&Boolean(a.deleted)===trash&&(kind==='all'||a.mime.startsWith(kind+'/'))&&a.name.toLowerCase().includes(query.toLowerCase()));return <><Title name="资产库" desc="在当前项目查找素材，下载原片或用作下一次创作的参考。"/><div className="asset-toolbar"><select aria-label="素材类型" value={kind} onChange={e=>setKind(e.target.value)}><option value="all">全部素材</option><option value="image">图片</option><option value="video">视频</option><option value="audio">音频</option></select><input aria-label="搜索资产名称" placeholder="搜索资产名称…" value={query} onChange={e=>setQuery(e.target.value)}/><Button onClick={()=>setTrash(!trash)}>{trash?'返回资产':'回收站'}</Button><label className="secondary-btn upload-media" tabIndex={0} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.click();}}><Plus size={15}/>上传素材<input hidden type="file" accept="image/png,image/jpeg,image/webp,video/mp4,audio/mpeg,audio/wav,audio/ogg,audio/flac" onChange={e=>{ctx.upload(e.target.files[0]).catch(()=>{});e.target.value='';}}/></label></div><div className="asset-grid">{filtered.map(a=><div className="asset-card" key={a.id}>{trash?<div className="trash-preview">已移入回收站</div>:a.mime.startsWith('video/')?<video src={a.url} controls preload="metadata"/>:a.mime.startsWith('audio/')?<audio src={a.url} controls/>:<button className="asset-zoom" aria-label={'放大查看 '+a.name} onClick={()=>showPreview(a)}><img src={a.url} alt={a.name} loading="lazy"/></button>}<div className="asset-body"><h3 title={a.name}>{a.name}</h3><small>{(a.bytes/1024).toFixed(0)} KB · {date(a.created_at)}</small><div className="actions">{!trash&&<a href={a.downloadUrl} download className="secondary-btn">下载</a>}{!trash&&<MediaCopyActions asset={a}/>}{!trash&&!a.mime.startsWith('image/')&&<Button onClick={()=>showPreview(a)}>查看原件</Button>}<Button onClick={async()=>{const name=await ask('资产名称',a.name);if(name)ctx.action(async()=>{const updated=await api('/assets/'+a.id,{name},'PATCH');setMore(xs=>xs.map(x=>x.id===a.id?updated:x));});}}>重命名</Button><Button onClick={()=>ctx.action(async()=>{const updated=await api('/assets/'+a.id,{deleted:!trash},'PATCH');setMore(xs=>xs.map(x=>x.id===a.id?updated:x));})}>{trash?'恢复':'移入回收站'}</Button>{!trash&&a.mime.startsWith('image/')&&<Button onClick={()=>{ctx.setReference(a.id);ctx.setActive('AI 图片');}}>编辑 / 变体</Button>}{!trash&&a.mime.startsWith('image/')&&<Button onClick={()=>{ctx.setReference(a.id);ctx.setActive('AI 视频');}}>生成视频</Button>}{!trash&&<Button onClick={()=>ctx.sendToCanvas(a)}>送入新画布</Button>}</div></div></div>)}</div>{preview&&<AssetViewer asset={preview} close={()=>showPreview(null)}/>}{!filtered.length&&<Empty>{query||kind!=='all'?'没有匹配的素材，请调整搜索或类型。':trash?'回收站为空。':'上传图片、MP4 视频或音频，在画布中使用。'}</Empty>}{next}<p className="hint">回收站保留原文件并占用存储空间。每个账号空间上限 {(ctx.config.storageLimit/1024**3).toFixed(1)} GB。</p></>}
function HistoryPage(ctx){
 const [query,setQuery]=useState(''),[kind,setKind]=useState('all'),[filter,setFilter]=useState('all');
 const {all,older,setMore,next}=usePages(ctx,'jobs');
 const pendingIds=older.filter(j=>j.project_id===ctx.pid&&['queued','running','blocked'].includes(j.status)).map(j=>j.id).join(',');
 useEffect(()=>{
  if(!pendingIds)return;
  let cancelled=false,busy=false;
  const previous=new Map(older.map(j=>[j.id,j]));
  async function sync(){
   if(busy)return;
   busy=true;
   try{
    const rows=await Promise.all(pendingIds.split(',').map(id=>api('/jobs/'+id)));
    if(cancelled)return;
    if(rows.some(j=>j.updated_at!==previous.get(j.id)?.updated_at||j.status!==previous.get(j.id)?.status)){
     const updates=new Map(rows.map(j=>[j.id,j]));
     setMore(xs=>xs.map(j=>updates.get(j.id)||j));
     rows.forEach(j=>previous.set(j.id,j));
     await ctx.refresh();
    }
   }catch{}finally{busy=false;}
  }
  sync();
  const timer=setInterval(sync,2500);
  return()=>{cancelled=true;clearInterval(timer);};
 },[pendingIds]);
 const list=all.filter(j=>j.project_id===ctx.pid&&(kind==='all'||(j.params?.director?'director':j.kind)===kind)&&
  (j.prompt+' '+j.model).toLowerCase().includes(query.trim().toLowerCase())&&(filter==='all'||j.status===filter));
 async function updateJob(id,operation){
  await ctx.act(()=>api('/jobs/'+id+'/'+operation,{}),operation==='resume'?'已恢复查询':'已取消排队');
  if(older.some(j=>j.id===id)){
   const job=await api('/jobs/'+id);
   setMore(xs=>xs.map(j=>j.id===id?job:j));
  }
 }
 return <>
  <Title name="创作历史" desc="查看当前项目的生成结果、导演对话和任务进度。"/>
  <div className="asset-toolbar">
   <input aria-label="搜索创作历史" placeholder="搜索提示词或模型…" value={query} onChange={e=>setQuery(e.target.value)}/>
   <select aria-label="任务类型" value={kind} onChange={e=>setKind(e.target.value)}>
    <option value="all">全部类型</option><option value="image">图片</option><option value="video">视频</option>
    <option value="agent">创作 Agent</option><option value="director">画布导演</option>
   </select>
   <select aria-label="任务状态" value={filter} onChange={e=>setFilter(e.target.value)}>
    <option value="all">所有状态</option>{Object.entries(labels).map(([k,v])=><option value={k} key={k}>{v}</option>)}
   </select>
  </div>
  <JobList {...ctx} list={list} updateJob={updateJob}/>
  {next}
 </>;
}
function Billing(ctx){
 const [kind,filter]=useState('all');
 const {all,next}=usePages(ctx,'ledger');
 const u=ctx.state.user,prices=ctx.config.prices;
 const rows=all.filter(l=>kind==='all'||l.kind===kind);
 return <>
  <Title name="积分与账单" desc="测试积分仅用于工作区内计费，不代表供应商的实际费用。"/>
  <div className="stats">
   <div><strong>{u.credits-u.held}</strong><span>可用测试积分</span></div>
   <div><strong>{u.held}</strong><span>任务冻结</span></div>
   <div><strong>{u.credits}</strong><span>总余额</span></div>
  </div>
  <div className="panel">
   <p>图片 {prices.image} 积分 / 张 · Agent {prices.agent} 积分 / 次 · 视频 {prices.video} 积分 / 段</p>
   <details className="ledger-rules"><summary>积分如何冻结和退回？</summary>
    <p>任务提交后暂时冻结积分，成功后才扣减。明确失败或取消排队会退回可用额度。结果未知时保留冻结，等待核对。</p>
    <p>注册赠送 {ctx.config.signupCredits} 积分，更多测试额度由管理员发放。</p>
   </details>
   <div className="ledger-heading">
    <h2>账户流水</h2>
    <select aria-label="流水类型" value={kind} onChange={e=>filter(e.target.value)}>
     <option value="all">全部流水</option>{Object.entries(money).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select>
   </div>
   {rows.length?<div className="table-wrap ledger-table"><table>
    <thead><tr><th>时间</th><th>类型</th><th>额度</th><th>结余 / 冻结</th><th>说明</th></tr></thead>
    <tbody>{rows.map(l=><tr key={l.id}>
     <td>{date(l.created_at)}</td><td>{money[l.kind]}</td>
     <td className={'amount-'+l.kind}>{l.kind==='capture'?'−':l.kind==='grant'?'+':''}{l.amount}</td>
     <td><span>结余 / 冻结　</span>{l.balance} / {l.held}</td><td>{l.note}</td>
    </tr>)}</tbody>
   </table></div>:<p role="status" className="hint">当前列表没有这类流水。</p>}
   {next}
  </div>
 </>;
}
function SettingsPage(ctx){const [tab,setTab]=useState('模型服务');const [users,setUsers]=useState([]),[uncertain,setUncertain]=useState([]),role=ctx.state.user.role,isAdmin=role==='admin',canOperate=isAdmin||role==='operator';const load=async()=>{if(canOperate){const [u,j]=await Promise.all([api('/admin/users'),api('/admin/uncertain')]);setUsers(u);setUncertain(j);}};useEffect(()=>{load().catch(e=>ctx.notify(e.message));},[]);const adminAction=fn=>ctx.action(async()=>{await fn();await load();});const roleName={admin:'管理员',operator:'运营',member:'平台用户'};return <><Title name="设置" desc="管理模型连接、登录密码和工作区权限。"/><div className="settings-tabs">{['模型服务','账号安全',...(canOperate?['成员与额度']:[])].map(name=><button key={name} aria-pressed={tab===name} onClick={()=>setTab(name)}>{name}</button>)}</div>{tab==='模型服务'&&<MuseSettings api={api} refresh={ctx.refresh} config={ctx.config} admin={isAdmin}/>}{tab==='账号安全'&&<form className="panel settings-form" onSubmit={e=>{e.preventDefault();const b=Object.fromEntries(new FormData(e.currentTarget));ctx.action(()=>api('/auth/password',b),'密码已更新，请重新登录');}}><h2>修改密码</h2><label>当前密码<input required name="currentPassword" type="password" autoComplete="current-password"/></label><label>新密码（至少 10 位）<input required name="password" type="password" minLength={10} maxLength={128} autoComplete="new-password"/></label><Button primary>更新密码并退出登录</Button></form>}{tab==='成员与额度'&&canOperate&&<><div className="panel"><h2>{isAdmin?'用户、角色与积分':'用户支持与积分'}</h2><p>{isAdmin?(ctx.config.registration?'开放注册，每人赠送 '+ctx.config.signupCredits+' 测试积分。':'当前已关闭注册。')+'管理员负责模型与角色配置。':'运营仅管理平台用户，可调整积分和账号状态，不能更改角色或模型配置。'}发放与任务消费均写入账本。</p><div className="table-wrap"><table><thead><tr><th>账号</th><th>角色</th><th>状态</th><th>余额 / 冻结</th><th>操作</th></tr></thead><tbody>{users.map(u=><tr key={u.id}><td>{u.username}</td><td>{isAdmin&&u.role!=='admin'?<select aria-label={u.username+'角色'} value={u.role} onChange={e=>adminAction(()=>api('/admin/users/'+u.id,{role:e.target.value},'PATCH'))}><option value="member">平台用户</option><option value="operator">运营</option></select>:roleName[u.role]||u.role}</td><td>{u.disabled?'停用':'正常'}</td><td>{u.credits} / {u.held}</td><td><div className="actions">{(isAdmin||u.role==='member')&&<Button onClick={async()=>{const amount=Number(await ask('发放多少测试积分？','100'));if(!Number.isSafeInteger(amount)||amount<=0)return;const note=await ask('发放说明','补充测试额度');if(note)adminAction(()=>api(`/admin/users/${u.id}/credits`,{amount,note},'POST',uid()));}}>发放积分</Button>}{(u.role==='member'||isAdmin&&u.role==='operator')&&<Button onClick={()=>adminAction(()=>api('/admin/users/'+u.id,{disabled:!u.disabled},'PATCH'))}>{u.disabled?'启用':'停用'}</Button>}</div></td></tr>)}</tbody></table></div></div><div className="panel"><h2>待核对任务</h2><p className="hint">先在上游核对请求是否成功；无结果可交付时再释放测试积分。释放不会撤销上游费用。</p>{uncertain.map(j=><div className="job" key={j.id}><strong>{j.prompt||j.username+' · '+j.model+' · '+j.cost+' 测试积分'}</strong><p>{j.error}</p><small>{j.id} · 上游 ID：{j.upstream_id||'未返回'}</small><Button onClick={async()=>{const note=await ask('请输入上游核对结果（至少 5 字）');if(note)adminAction(()=>api('/admin/jobs/'+j.id+'/release',{note}));}}>已核对，释放额度</Button></div>)}{!uncertain.length&&<p>没有待核对任务。</p>}</div></>}</>}
createRoot(document.getElementById('root')).render(<><App/><DialogHost/></>);
