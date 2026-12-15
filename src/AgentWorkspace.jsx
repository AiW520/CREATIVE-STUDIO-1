import React,{useRef,useState} from 'react';
import {ArrowUpRight,ArrowUp,Sparkles,Clock3,Workflow,Image,History,PenLine} from 'lucide-react';
import SkillLibrary from './SkillLibrary.jsx';
import {JobState,useDraft} from './Creator.jsx';

export function AgentWorkspace(ctx){
 const {state,pid,config,jobs,api,uid,act,action,confirmAction,pending,openCanvas,setActive,planSummary,notify}=ctx;
 const key='muse:creator:'+state.user.id+':'+pid+':创作 Agent';
 const [draft,patch]=useDraft(key),[id,select]=useState(''),[edits,edit]=useState({});
 const input=useRef(null),lock=useRef(false);
 const plans=jobs.filter(j=>j.kind==='agent'&&!j.params?.director);
 const job=plans.find(j=>j.id===id)??plans[0];
 const original=job?.result?.plan??[],rows=edits[job?.id]??original;
 const modelOptions=(config.models?.agent||[]).filter(m=>m.enabled&&m.available),model=modelOptions.some(m=>m.id===draft.model)?draft.model:config.agentModel;
 const cost=config.prices.agent,available=state.user.credits-state.user.held;
 const canSubmit=!!model&&!!pid&&!!draft.text.trim()&&cost<=available&&!pending;
 const prompt=async text=>{
  if(draft.text.trim()&&draft.text!==text&&!await confirmAction('替换当前创作简报？'))return;
  patch({text});input.current?.focus();
 };
 async function submit(e){
  e.preventDefault();
  if(!canSubmit||lock.current)return;
  lock.current=true;
  try{
   if(!await confirmAction('使用 '+model+' 生成创作计划，冻结 '+cost+' 测试积分。图片生成将单独确认。'))return;
   const body={kind:'agent',model,projectId:pid,prompt:draft.text,expectedCost:cost};
   const signature=JSON.stringify(body);
   const request=draft.request?.signature===signature?draft.request:{signature,key:uid()};
   patch({request});
   const result=await act(()=>api('/jobs',body,'POST',request.key),'已提交创作简报');
   select(result.jobs[0].id);patch({request:null});
  }catch{}finally{lock.current=false;}
 }
 async function toCanvas(){
  if(lock.current)return;
  lock.current=true;
  try{
   const nodes=[],edges=[];
   rows.forEach((item,i)=>{
    const y=48+i*390;
    nodes.push({id:'p'+i,type:'prompt',title:item.title,text:item.prompt,x:48,y},
     {id:'i'+i,type:'image',title:'生成画面 '+(i+1),x:360,y},{id:'o'+i,type:'output',title:'预览 '+(i+1),x:672,y});
    edges.push({from:'p'+i,to:'i'+i},{from:'i'+i,to:'o'+i});
   });
   const created=await act(()=>api('/canvases',{projectId:pid,name:job.prompt.slice(0,36),document:{nodes,edges}}));
   openCanvas(pid,created.id);
  }catch{}finally{lock.current=false;}
 }
 const changed=rows.some((p,i)=>p.prompt!==original[i].prompt);
 const blank=rows.some(p=>!p.prompt.trim());
 async function generate(){
  const expectedCost=rows.length*config.prices.image;
  if(lock.current||!await confirmAction('使用 '+config.imageModel+' 按原计划生成 '+rows.length+' 张图片，冻结 '+expectedCost+' 测试积分。已执行过的计划将复用原任务。'))return;
  lock.current=true;
  try{
   await act(()=>api('/jobs/'+job.id+'/execute',{expectedCost}));
   setActive('AI 图片');notify('已打开图片工作区，可在创作历史查看所有任务');
  }catch{}finally{lock.current=false;}
 }
 return <div className="agent-space">
  <header className="agent-title"><div><h1>创作 Agent</h1><p>把创意拆成可编辑的画面计划，直接生成或送入画布。</p></div>
   <button className="secondary-btn" onClick={()=>setActive('创作历史')}><History size={15}/>创作历史</button>
  </header>
  <div className="agent-grid">
   <div className="agent-center">
    <section className="agent-hero">
     <div className="agent-intro"><Sparkles size={18}/> 视觉策划</div>
     <h2>今天想创作什么？</h2>
     <form onSubmit={submit}>
      <textarea aria-label="创作简报" value={draft.text} ref={input} required maxLength={4000} placeholder="例如，为一款木质香氛策划 3 张海报，分别体现森林、雨水和晨光…" onChange={e=>patch({text:e.target.value})}
       onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form.requestSubmit();}}}/>
      {modelOptions.length>1&&<label className="agent-model-picker">策划模型<select value={model} onChange={e=>patch({model:e.target.value})}>{modelOptions.map(m=><option key={m.id} value={m.id}>{m.id}</option>)}</select></label>}<div><span>{model||'尚未配置模型'} · {cost} 积分</span><button disabled={!canSubmit}>{pending?'提交中…':cost>available?'积分不足':'生成计划'}<ArrowUp size={16}/></button></div>
     </form>
    </section>
    {job&&<section className="agent-result">
     <div className="agent-row"><strong>创作计划</strong><button onClick={()=>prompt(job.prompt)}><PenLine size={14}/>复用简报</button></div>
     {job.status==='succeeded'?<>
      <p>{planSummary(job.result)}</p>
      {rows.map((item,i)=><label key={i}><span>{String(i+1).padStart(2,'0')}　{item.title}</span>
       <textarea value={item.prompt} rows={3} maxLength={4000} onChange={e=>edit({...edits,[job.id]:rows.map((p,k)=>k===i?{...p,prompt:e.target.value}:p)})}/>
      </label>)}
      {rows.length?<><div className="actions">
       <button className="secondary-btn" disabled={pending||blank} onClick={toCanvas}><Workflow size={15}/>在画布继续</button>
       {changed?<button className="secondary-btn" onClick={()=>edit({...edits,[job.id]:original})}>恢复原计划</button>:
        <button className="generate-btn" disabled={pending||blank||!config.configured||available<rows.length*config.prices.image} onClick={generate}><Image size={15}/>生成 {rows.length} 张 · {rows.length*config.prices.image} 积分</button>}
      </div><small>{changed?'改动暂存在本页，请送入画布保存并运行。':'送入画布只建节点，运行前可再次调整。'}</small></>:<p>这次回复没有可执行的图片提示词。请在简报里指定 1–4 张画面。</p>}
     </>:<JobState job={job} api={api} action={action}/>}
    </section>}
    <SkillLibrary needsProject={!pid} config={config} assets={ctx.assets} upload={ctx.upload} busy={!!pending||!pid} create={async(name,document)=>{
     const canvas=await act(()=>api('/canvases',{projectId:pid,name,document}));
     openCanvas(pid,canvas.id);
    }}/>
   </div>
   <aside className="agent-rail">
    <h3><Clock3 size={16}/>最近计划</h3>
    {plans.length===0?<p>当前项目还没有计划。提交简报后，可在这里切换和复用。</p>:plans.map(j=><button key={j.id} aria-pressed={j.id===job.id} onClick={()=>select(j.id)}>
     <strong>{j.prompt}</strong><small>{new Date(j.created_at).toLocaleDateString('zh-CN')} · {j.result?.plan?.length?j.result.plan.length+' 个画面':({queued:'排队中',running:'策划中',failed:'失败',uncertain:'待核对',cancelled:'已取消'})[j.status]||'文字回复'}</small>
    </button>)}
    <h3><Workflow size={16}/>想直接对话？</h3>
    <p>上传参考图或视频，让 AI 导演帮你搭建并调整工作流。</p>
    <button className="rail-link" onClick={()=>openCanvas(pid)}>打开无限画布<ArrowUpRight size={16}/></button>
   </aside>
  </div>
 </div>;
}
