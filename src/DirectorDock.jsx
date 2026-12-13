import React,{useEffect,useRef,useState} from 'react';
import {Expand,Shrink,PanelRightClose} from 'lucide-react';

const minimum=304;
const clamp=(value,max)=>Math.max(minimum,Math.min(max,value));
const storageKey='muse:director-width';
function readWidth(){
 try{return Number(localStorage.getItem(storageKey))||0;}catch{return 0;}
}
export default function DirectorDock({open,onClose,children}){
 const dock=useRef(null),drag=useRef(null),toggle=useRef(null);
 const [preferred,setPreferred]=useState(readWidth),[available,setAvailable]=useState(0);
 const [full,setFull]=useState(false),[resizing,setResizing]=useState(false);
 useEffect(()=>{
  const el=dock.current.parentElement;
  const observer=new ResizeObserver(()=>setAvailable(el.clientWidth));
  observer.observe(el);
  return()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  if(!open)setFull(false);
 },[open]);
 useEffect(()=>{
  if(!full)return;
  const close=e=>{if(e.key==='Escape'&&!e.isComposing&&!document.querySelector('.app-dialog')){setFull(false);toggle.current?.focus();}};
  window.addEventListener('keydown',close);
  return()=>window.removeEventListener('keydown',close);
 },[full]);
 const max=Math.max(minimum,available-410);
 const width=clamp(preferred||Math.min(420,Math.round(available*.28),max),max);
 function commit(value){
  setPreferred(value);
  try{localStorage.setItem(storageKey,String(value));}catch{}
 }
 function move(e){
  if(e.pointerId!==drag.current?.id)return;
  const value=clamp(Math.round(drag.current.width+drag.current.x-e.clientX),max);
  drag.current.value=value;setPreferred(value);
 }
 function end(e){
  if(e.pointerId!==drag.current?.id)return;
  commit(drag.current.value);drag.current=null;setResizing(false);
 }
 return <div ref={dock} hidden={!open} className={'sc-dock'+(full?' sc-dock-full':'')+(resizing?' sc-resizing':'')} style={{width}}>
  <div role="separator" aria-label="调整导演侧栏宽度" aria-orientation="vertical" tabIndex={0} aria-valuemin={minimum} aria-valuemax={max} aria-valuenow={width}
   title="拖动调整宽度，双击恢复默认" className="sc-splitter"
   onDoubleClick={()=>commit(0)}
   onPointerDown={e=>{
    if(e.button!==0)return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={id:e.pointerId,width,x:e.clientX,value:preferred};setResizing(true);
   }}
   onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
   onKeyDown={e=>{
    const step=e.shiftKey?60:16;
    const values={ArrowLeft:width+step,ArrowRight:width-step,Home:minimum,End:max};
    if(e.key==='Enter'){commit(0);return;}
    if(Object.hasOwn(values,e.key)){e.preventDefault();commit(clamp(values[e.key],max));}
   }}/>
  <div className="sc-panel">
   {children(()=>setFull(false))}
   <div className="sc-dock-actions">
    <button ref={toggle} type="button" title={full?'还原侧栏 (Esc)':'展开对话面板'} aria-label={full?'还原侧栏':'展开对话面板'} aria-expanded={full} onClick={()=>setFull(!full)}>
     {full?<Shrink size={15}/>:<Expand size={15}/>}
    </button>
    <button type="button" title="收起侧栏" aria-label="收起导演侧栏" onClick={onClose}><PanelRightClose size={16}/></button>
   </div>
  </div>
 </div>;
}
