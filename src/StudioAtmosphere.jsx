import React,{useEffect,useRef,useState} from 'react';
import {Pause,Play} from 'lucide-react';
import './atmosphere.css';

export default function StudioAtmosphere(){
 const canvas=useRef(null),time=useRef(0);
 const [paused,setPaused]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
 useEffect(()=>{
  const surface=canvas.current,ctx=surface.getContext('2d');
  if(!ctx)return;
  const media=matchMedia('(prefers-reduced-motion: reduce)');
  const onPreference=()=>setPaused(media.matches);
  let w=0,h=0,raf=0,onscreen=true,last=0,seed=29;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const points=Array.from({length:104},()=>Array.from({length:5},rand));
  function draw(){
   ctx.clearRect(0,0,w,h);
   for(const [a,b,c,d,e] of points){
    const x=((a+time.current*(.004+c*.012))%1)*w;
    const y=((b+1-(time.current*(.006+c*.023))%1)%1)*h+Math.sin(time.current*.45+e*8)*6;
    const alpha=(.08+d*.43)*(.67+.33*Math.sin(time.current*.8+c*6));
    ctx.fillStyle=(e>.78?'rgba(167,215,255,':'rgba(225,210,255,')+alpha+')';
    ctx.fillRect(x,y,1.1+d*2,.9+d*1.2);
   }
  }
  function frame(ms){
   if(!last)last=ms-34;
   if(ms-last>=32){time.current+=Math.min(64,ms-last)/1000;last=ms;draw();}
   raf=requestAnimationFrame(frame);
  }
  function schedule(){
   cancelAnimationFrame(raf);last=0;
   if(onscreen&&!document.hidden&&!paused)raf=requestAnimationFrame(frame);
  }
  const resize=new ResizeObserver(()=>{
   const rect=surface.getBoundingClientRect(),scale=Math.min(devicePixelRatio,1.5);
   surface.width=Math.max(1,Math.round(rect.width*scale));surface.height=Math.max(1,Math.round(rect.height*scale));
   w=rect.width;h=rect.height;ctx.setTransform(scale,0,0,scale,0,0);draw();
  });
  const visible=new IntersectionObserver(([item])=>{onscreen=item.isIntersecting;schedule();});
  resize.observe(surface);visible.observe(surface);document.addEventListener('visibilitychange',schedule);
  media.addEventListener('change',onPreference);
  return()=>{cancelAnimationFrame(raf);resize.disconnect();visible.disconnect();document.removeEventListener('visibilitychange',schedule);media.removeEventListener('change',onPreference);};
 },[paused]);
 const label=paused?'播放粒子动画':'暂停粒子动画';
 return <><canvas className="studio-dust" ref={canvas} aria-hidden="true"/><button type="button" className="motion-control" onClick={()=>setPaused(!paused)} title={label} aria-label={label}>{paused?<Play size={15}/>:<Pause size={15}/>}</button></>;
}
