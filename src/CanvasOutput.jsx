import {W,bounds} from './canvas-layout.mjs';
import React,{useRef,useEffect,useState} from 'react';
import {Check,ChevronLeft,ChevronRight,Download,Expand,Image as ImageIcon,LoaderCircle,Play,Video,X,AlertCircle,Sparkles} from 'lucide-react';

export function Elapsed({since}){
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
 const s=Math.max(0,Math.floor((now-Date.parse(since))/1000))||0;
 return <time>{Math.floor(s/60)}:{String(s%60).padStart(2,'0')}</time>;
}

export function AssetViewer({asset,close}){
 const ref=useRef(null);
 useEffect(()=>{const el=ref.current;el.showModal();return()=>el.close();},[]);
 return <dialog ref={ref} className="sc-viewer" aria-label="查看原件" onCancel={close} onClick={e=>{if(e.target===ref.current)close();}}>
  <div><a href={asset.downloadUrl} download><Download size={16}/>下载原件</a><button onClick={close} aria-label="关闭预览"><X size={20}/></button></div>
  {asset.mime.startsWith('video/')?<video controls autoPlay src={asset.url}/>:<img src={asset.url} alt={asset.name}/>}
 </dialog>;
}

export function OutputFrame({node,sources,latest,displayStatus,open,run,resume,busy}){
 const slides=sources.flatMap(source=>{
  const job=latest.get(source.id);
  return job?.assets?.length?job.assets.map(asset=>({source,job,asset})):[{source,job}];
 });
 const [index,setIndex]=useState(0);
 const page=Math.min(index,slides.length-1);
 const {source,job,asset}=slides[page];
 const video=source.type==='video',Icon=video?Video:ImageIcon;
 const pending=job&&['queued','running','blocked'].includes(job.status);
 const label=job?displayStatus(job):'等待运行';
 const [failed,setFailed]=useState('');
 const missing=asset&&failed===asset.id;
 return <div className="sc-frame" style={{height:node.frameHeight-45}}>
  <div className={'sc-screen '+(pending?'is-generating':'')}>
   {asset&&!missing?<>
    {asset.mime.startsWith('video/')?<video src={asset.url} controls playsInline preload="metadata" onError={()=>setFailed(asset.id)}/>:
     <button className="sc-screen-image" aria-label="放大图片" onClick={()=>open(asset)}><img src={asset.url} alt={asset.name} onError={()=>setFailed(asset.id)}/></button>}
    <div className="sc-frame-tools">
     <button aria-label="查看原件" title="查看原件" onClick={()=>open(asset)}><Expand size={15}/></button>
     <a href={asset.downloadUrl} aria-label="下载原件" title="下载原件" download><Download size={15}/></a>
    </div>
   </>:<div className="sc-frame-state" role="status">
    {pending?<><div className="sc-pulse"><Icon size={25}/></div><strong>{label}</strong><Elapsed since={job.created_at}/></>:
     !job?<><Icon size={26}/><strong>{video?'视频':'图片'}将在这里显示</strong><button disabled={busy} onClick={()=>run(source.id)}><Play size={13}/>运行此节点</button></>:
     <><AlertCircle size={22}/><strong>{missing?'预览加载失败':job.status==='succeeded'?'素材已移除':label}</strong>
      {job.error&&<small>{job.error}</small>}
      {job.canResume&&<button onClick={()=>resume(job)}>恢复查询</button>}
      {missing&&<button onClick={()=>setFailed('')}>重新加载</button>}
     </>}
   </div>}
  </div>
  <div className="sc-frame-foot">
   <span className={pending?'pending':asset?'ready':''}>{pending?<LoaderCircle size={13}/>:asset?<Check size={14}/>:<Icon size={13}/>}{label}</span>
   {slides.length>1?<div><button aria-label="上一个结果" disabled={page===0} onClick={()=>setIndex(page-1)}><ChevronLeft size={14}/></button>{page+1} / {slides.length}<button aria-label="下一个结果" disabled={page===slides.length-1} onClick={()=>setIndex(page+1)}><ChevronRight size={14}/></button></div>:
    <small>{job?.model||source.model||source.ratio||source.size||'自动'}</small>}
  </div>
 </div>;
}

export function LivePlan({draft,job,labels,doc,viewport}){
 const ops=draft?.operations||[];
 const planned=new Map(),links=[],updated=new Set();
 for(const op of ops){
  if(op.tool==='create_node'&&!planned.has(op.id)){
   const i=planned.size;
   planned.set(op.id,{...op,x:op.x??(i%3)*306,y:op.y??Math.floor(i/3)*220,frameHeight:144});
  }else if(op.tool==='connect_nodes')links.push(op);
  else if(op.tool==='update_node')updated.add(op.id);
 }
 const count=planned.size;
 for(const node of doc.nodes){
  if(!planned.has(node.id)&&(updated.has(node.id)||links.some(e=>e.from===node.id||e.to===node.id)))
   planned.set(node.id,{...node,frameHeight:144,existing:true});
 }
 const nodes=[...planned.values()],b=bounds(nodes);
 const z=Math.min(1.12,Math.max(40,viewport.w-70)/b.w,Math.max(50,viewport.h-116)/b.h);
 const phase=ops.length?'正在编排节点':draft?.stage==='planning'?'正在撰写方案':job.status==='queued'?'等待导演接手':'导演正在构思';
 const graph=nodes.length>0,compact=graph||doc.nodes.length;
 return <>
  {graph&&<div className="sc-sketch" aria-label="节点草稿">
   <div className="sc-world" style={{transform:'translate('+((viewport.w-b.w*z)/2-b.x*z)+'px,'+((viewport.h-b.h*z)/2-b.y*z-26)+'px) scale('+z+')'}}>
    <svg width="1" height="1" className="sc-lines">{links.map(({from,to},i)=>{
     const a=planned.get(from),t=planned.get(to);if(!a||!t)return null;
     const mid=(a.x+W+t.x)/2;
     return <path key={i} className="sc-line-in" d={'M '+(a.x+W)+' '+(a.y+36)+' C '+mid+' '+(a.y+36)+','+mid+' '+(t.y+36)+','+t.x+' '+(t.y+36)}/>;
    })}</svg>
    {nodes.map(n=><div key={n.id} className="sc-ghost" style={{left:n.x,top:n.y,width:W}}>
     <div><Sparkles size={15}/>{n.title||labels[n.type]||'新节点'}</div>
     {n.text?<p>{n.text}</p>:<div className="sc-ghost-body"><i/><i/><i/></div>}
    </div>)}
   </div>
  </div>}
  <aside aria-label="导演实时规划" className={'sc-live-plan '+(compact?'is-compact':'')} role="status">
   <div><Sparkles size={16}/><strong>{phase}</strong><Elapsed since={job.created_at}/></div>
   {!compact&&<p>{job.prompt}</p>}
   {!graph&&<div className="sc-plan-track"><div className="sc-plan-wave"><i/><i/><i/></div></div>}
   {ops.length>0&&<small>草稿 · {count} 个新节点 · {links.length} 条连线{updated.size?' · '+updated.size+' 处修改':''}</small>}
  </aside>
 </>;
}
