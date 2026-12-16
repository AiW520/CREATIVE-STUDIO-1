import {W,bounds} from './canvas-layout.mjs';
import React,{useRef,useEffect,useState} from 'react';
import {Check,ChevronLeft,ChevronRight,Copy,Link2,Download,Expand,Image as ImageIcon,LoaderCircle,Play,Video,Music2,X,AlertCircle,Sparkles} from 'lucide-react';

export async function copyAssetLink(asset){
 const value=new URL(asset.url,location.href).href;
 if(navigator.clipboard?.writeText)try{await navigator.clipboard.writeText(value);return;}catch{}
 const input=document.createElement('textarea');input.value=value;input.style.position='fixed';input.style.opacity='0';const focus=document.activeElement;(document.querySelector('dialog[open]')||document.body).append(input);input.select();
 try{if(!document.execCommand('copy'))throw Error('复制链接失败');}finally{input.remove();if(focus instanceof HTMLElement)focus.focus({preventScroll:true});}
}

async function copyImage(asset){
 if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw Error('浏览器不支持图片剪贴板');
 const imageBlob=(async()=>{
  const response=await fetch(asset.url,{credentials:'same-origin'});
  if(!response.ok)throw Error('图片读取失败');
  const blob=await response.blob();
  if(blob.type==='image/png')return blob;
  const bitmap=await createImageBitmap(blob);
  try{
   const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
   canvas.getContext('2d').drawImage(bitmap,0,0);
   return await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('图片转换失败')),'image/png'));
  }finally{bitmap.close();}
 })();
 imageBlob.catch(()=>{});
 await navigator.clipboard.write([new ClipboardItem({'image/png':imageBlob})]);
}

export async function copyImageOrLink(asset){
 try{await copyImage(asset);return '图片已复制';}
 catch{await copyAssetLink(asset);return '暂不支持复制图片，已复制链接';}
}

export function MediaCopyActions({asset,compact=false}){
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{
  if(!message)return;
  const timer=setTimeout(()=>setMessage(''),3000);
  return ()=>clearTimeout(timer);
 },[message]);
 async function copy(image){
  setMessage('');setBusy(true);
  try{
   if(image)setMessage(await copyImageOrLink(asset));
   else{await copyAssetLink(asset);setMessage('链接已复制 · 需本人登录');}
  }catch{setMessage('复制失败，请下载原件');}
  finally{setBusy(false);}
 }
 return <span className="sc-copy-actions">
  <button type="button" disabled={busy} aria-label="复制链接" title="复制链接 · 需本人登录" onClick={()=>copy(false)}><Link2 size={15}/>{!compact&&'复制链接'}</button>
  {asset.mime.startsWith('image/')&&<button type="button" disabled={busy} aria-label="复制图片" title="复制图片" onClick={()=>copy(true)}><Copy size={15}/>{!compact&&'复制图片'}</button>}
  {message&&<small role="status" className={compact?'sc-copy-toast':''}>{message}</small>}
 </span>;
}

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
  <div><MediaCopyActions key={asset.id} asset={asset}/><a href={asset.downloadUrl} download><Download size={16}/>下载原件</a><button onClick={close} aria-label="关闭预览"><X size={20}/></button></div>
  {asset.mime.startsWith('video/')?<video controls autoPlay src={asset.url}/>:asset.mime.startsWith('audio/')?<audio controls autoPlay src={asset.url}/>:<img src={asset.url} alt={asset.name}/>}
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
 const audio=asset?.mime?.startsWith('audio/');
 const video=source.type==='video'||asset?.mime?.startsWith('video/'),Icon=audio?Music2:video?Video:ImageIcon;
 const pending=job&&['queued','running','blocked'].includes(job.status);
 const label=job?displayStatus(job):'等待运行';
 const [failed,setFailed]=useState('');
 const missing=asset&&failed===asset.id;
 return <div className="sc-frame" style={{height:node.frameHeight-45}}>
  <div className={'sc-screen '+(pending?'is-generating':'')}>
   {asset&&!missing?<>
    {asset.mime.startsWith('video/')?<video src={asset.url} controls playsInline preload="metadata" onError={()=>setFailed(asset.id)}/>:
     audio?<audio src={asset.url} controls preload="metadata" onError={()=>setFailed(asset.id)}/>:
     <button className="sc-screen-image" aria-label="放大图片" onClick={()=>open(asset)}><img src={asset.url} alt={asset.name} onError={()=>setFailed(asset.id)}/></button>}
    <div className="sc-frame-tools">
     <MediaCopyActions key={asset.id} asset={asset} compact/>
     <button aria-label="查看原件" title="查看原件" onClick={()=>open(asset)}><Expand size={15}/></button>
     <a href={asset.downloadUrl} aria-label="下载原件" title="下载原件" download><Download size={15}/></a>
    </div>
   </>:<div className="sc-frame-state" role="status">
    {pending?<><div className="sc-pulse"><Icon size={25}/></div><strong>{label}</strong><Elapsed since={job.created_at}/></>:
     !job?<><Icon size={26}/><strong>{audio?'音频':video?'视频':'图片'}将在这里显示</strong><button disabled={busy} onClick={()=>run(source.id)}><Play size={13}/>运行此节点</button></>:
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
