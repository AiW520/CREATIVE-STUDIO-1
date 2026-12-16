import React,{useEffect,useRef,useState} from 'react';
import {Scan,ArrowUpRight,ArrowLeft,ArrowRight,ImagePlus,Image as ImageIcon,Video,Package,Plus,X,Download,Sparkles,LoaderCircle,Check,SlidersHorizontal,RotateCcw} from 'lucide-react';
import './creator.css';
import {MediaCopyActions} from './CanvasOutput.jsx';

const statusText={blocked:'等待上游结果',stale:'待更新',queued:'排队中',running:'正在创作',succeeded:'已完成',failed:'生成失败 · 积分已退回',cancelled:'已取消',uncertain:'待核对 · 积分冻结中'};
const pageInfo={
 'AI 图片':{icon:ImageIcon,subtitle:'把脑海里的画面，变成作品。',label:'想创作什么画面？',placeholder:'描述主体、环境和光线，也可以添加一张参考图…',examples:[['产品摄影','一只奶油白陶瓷花瓶，浅绿色桌面，柔和窗光，极简产品摄影，无文字。'],['杂志人像','复古杂志风格人像，暖色胶片质感，自然神态，浅灰色背景，柔和侧光。'],['空间灵感','安静的日式书房，木质书桌与纸灯，午后的光落在地板上，建筑摄影。']]},
 'AI 视频':{icon:Video,subtitle:'描述一个镜头，让灵感动起来。',label:'这个镜头发生了什么？',placeholder:'描述主体的动作、镜头运动和画面氛围…',examples:[['产品短片','一只白色陶瓷花瓶放在木桌上，窗帘轻轻摆动，镜头缓慢推进，温暖自然光，无文字。'],['自然风景','清晨薄雾中的山谷，云雾缓慢流动，镜头平稳向前，柔和晨光，电影感。'],['城市日常','雨后的城市街角，行人撑伞经过，镜头固定，路面倒映暖色灯光，安静的生活感。']]},
 '商品工作室':{icon:Package,subtitle:'一个商品，多种场景。',label:'哪些商品细节需要保留？',placeholder:'描述商品材质、颜色、造型，以及必须保留的细节…',examples:[]}
};
const scenePresets=['白色背景，干净的电商主图','自然窗光，简洁的生活场景','近景特写，展示材质与细节'];
const defaults={text:'',size:'auto',asset:'',duration:'auto',ratio:'auto',resolution:'auto',model:'',scenes:scenePresets.slice(0,2)};
export function useDraft(key){
 const [draft,setDraft]=useState(()=>{try{const saved=JSON.parse(sessionStorage.getItem(key));return {...defaults,...saved,scenes:Array.isArray(saved?.scenes)&&saved.scenes.length?saved.scenes:defaults.scenes};}catch{return {...defaults};}});
 useEffect(()=>{try{sessionStorage.setItem(key,JSON.stringify(draft));}catch{}},[draft,key]);
 return [draft,patch=>setDraft(d=>({...d,...patch}))];
}
export function CreatorHeading({title,subtitle,children}){return <header className="creator-heading"><div><h1>{title}<span className="creator-dot"/></h1><p>{subtitle}</p></div>{children}</header>}
function Choices({label,value,onChange,options}){return <fieldset className="creator-choices"><legend>{label}</legend><div>{options.map(([v,name,shape,detail])=><button type="button" key={v} aria-pressed={value===v} className={value===v?'chosen':''} onClick={()=>onChange(v)}>{shape&&<i style={{aspectRatio:shape}}/>}<span>{name}{detail&&<small>{detail}</small>}</span></button>)}</div></fieldset>}
function ImageSizes({sizes,value,onChange}){
 if(sizes.length<=4)return <Choices label="画面比例" value={value} onChange={onChange} options={sizes.map(s=>[s.value,s.label,s.shape,s.detail])}/>;
 const current=sizes.find(s=>s.value===value);
 return <fieldset className="creator-choices image-sizes">
  <legend>画面比例<output aria-live="polite">{current?.detail}</output></legend>
  <div>{sizes.map(({value:v,label,shape,detail})=>{
   const [w,h]=label.split(':').map(Number);
   return <button key={v} type="button" title={label+' · '+detail} aria-pressed={value===v} onClick={()=>onChange(v)}>
    <span aria-hidden="true">{shape?<i style={{aspectRatio:shape,height:18*Math.min(1,h/w)}}/>:<Scan size={18}/>}</span>
    {label}
   </button>;
  })}</div>
 </fieldset>;
}
function ReferencePicker({assets,value,onChange,upload,required=false,busy}){
 const [open,setOpen]=useState(false);const file=useRef(null);const chosen=assets.find(a=>a.id===value);const images=assets.filter(a=>a.mime.startsWith('image/'));
 async function choose(f){if(!f||busy)return;try{const a=await upload(f);if(a)onChange(a.id);}catch{}}
 return <section className="creator-reference" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f?.type.startsWith('image/'))choose(f);}}><div className="creator-label"><span>{required?'商品参考图':'参考图'}<small>{required?'必选':'可选'}</small></span>{value&&<button type="button" className="quiet-button" onClick={()=>onChange('')}>移除</button>}</div>
 <input ref={file} hidden type="file" aria-label="上传参考图" accept="image/png,image/jpeg,image/webp" onChange={async e=>{const selected=e.target.files[0];e.target.value='';choose(selected);}}/>
 {value?<div className="reference-selected"><img src={'/api/assets/'+value+'/file'} alt="已选择的参考图"/><div><strong>{chosen?.name||'已选参考图'}</strong><button type="button" className="quiet-button" onClick={()=>setOpen(!open)}>更换参考图</button></div></div>:<button type="button" className="reference-drop" disabled={busy} onClick={()=>file.current?.click()}><ImagePlus size={21}/><span>上传或拖入{required?'商品':'参考'}图<small>PNG、JPG、WebP · 最大 20 MB</small></span><Plus size={16}/></button>}
 <div className="reference-links"><button type="button" className="quiet-button" onClick={()=>setOpen(!open)} aria-expanded={open}>{open?'收起资产':'从资产库选择'}{!open&&<ArrowUpRight size={13}/>}</button>{value&&<button type="button" className="quiet-button" disabled={busy} onClick={()=>file.current?.click()}>上传新图片</button>}</div>
 {open&&<div className="reference-library">{images.length?images.map(a=><button type="button" key={a.id} title={a.name} aria-label={'选择参考图：'+a.name} aria-pressed={value===a.id} onClick={()=>{onChange(a.id);setOpen(false);}}><img src={a.url} alt={a.name}/>{value===a.id&&<Check size={16}/>}</button>):<p>还没有图片，先上传一张吧。</p>}</div>}
 </section>
}
export function JobState({job,action,api}){
 const working=['queued','running','blocked'].includes(job.status);
 return <div className={'creation-state '+job.status}>{working?<LoaderCircle className="spin" size={30}/>:<RotateCcw size={28}/>}<h3>{statusText[job.status]}</h3><p>{working?'可以继续构思，作品完成后会自动出现在这里。':job.status==='uncertain'?'结果还需要核对，系统不会自动重复生成。':'调整想法后，可以开始一次新的创作。'}</p>{job.error&&<details><summary>查看原因</summary><p>{job.error}</p></details>}{job.canCancel&&<button className="quiet-button" onClick={()=>action(()=>api('/jobs/'+job.id+'/cancel',{}))}>取消排队</button>}{job.canResume&&<button className="secondary-btn" onClick={()=>action(()=>api('/jobs/'+job.id+'/resume',{}),'已尝试恢复结果查询')}>恢复结果查询</button>}</div>
}
export default function Creator(ctx){
 const {mode,pid,state,config,jobs,assets,reference,setReference,setActive,pending,act,action,notify,api,uid,confirmAction}=ctx;
 const product=mode==='商品工作室',kind=mode==='AI 视频'?'video':'image';const info=pageInfo[mode],Icon=info.icon;
 const capability=config.capabilities?.[kind];
 const storageKey=`muse:creator:${state.user.id}:${pid}:${mode}`;const [draft,patch]=useDraft(storageKey);const {text,asset,duration,ratio,resolution,scenes}=draft;
 const modelOptions=(config.models?.[kind]||[]).filter(m=>m.enabled&&m.available&&m.capability);
 const model=modelOptions.some(m=>m.id===draft.model)?draft.model:config[kind+'Model'];
 const selectedCapability=modelOptions.find(m=>m.id===model)?.capabilities||capability;
 const sizes=kind==='image'?selectedCapability?.sizes||[]:[];
 const size=kind==='image'&&!sizes.some(s=>s.value===draft.size)?selectedCapability?.defaultSize||'auto':draft.size;
 const [selected,setSelected]=useState(''),[filter,setFilter]=useState('all');const promptRef=useRef(null);const requestKey=useRef(null),submitting=useRef(false);
 useEffect(()=>{if(reference){patch({asset:reference});setReference('');}},[reference]);
 const list=jobs.filter(j=>j.kind===kind&&(!product||j.prompt.startsWith('商品要求：')&&j.prompt.includes('\n场景：'))&&(filter!=='done'||j.status==='succeeded'));
 const strip=useRef(null);
 useEffect(()=>{const el=strip.current?.querySelector('[aria-pressed=true]');if(el)strip.current.scrollLeft=el.offsetLeft-strip.current.clientWidth/2+el.clientWidth/2;},[selected,filter]);
 const job=list.find(j=>j.id===selected)||list[0],index=list.findIndex(j=>j.id===job?.id);
 const cleanScenes=scenes.map(s=>s.trim()).filter(Boolean),cost=config.prices[kind]*(product?cleanScenes.length:1),available=state.user.credits-state.user.held;
 const productPrompt=scene=>`商品要求：${text}\n场景：${scene}\n尽量保留参考图片中的商品外形、材质、标识和颜色。`;
 const tooLong=product&&cleanScenes.some(scene=>productPrompt(scene).length>4000);
 const valid=capability&&text.trim()&&!tooLong&&(!product||(asset&&cleanScenes.length===scenes.length))&&cost<=available;
 async function submit(e){e.preventDefault();if(submitting.current||pending||!valid||!model||!pid)return;
  const body=product?{projectId:pid,items:cleanScenes.map(s=>({prompt:productPrompt(s),assetId:asset,size,model})),expectedCost:cost}:{kind,projectId:pid,prompt:text,size,model,assetId:asset||undefined,duration,ratio,resolution,expectedCost:cost};
  const signature=JSON.stringify(body);if(requestKey.current?.signature!==signature){let saved;try{saved=JSON.parse(sessionStorage.getItem(storageKey+':request'));}catch{}requestKey.current=saved?.signature===signature?saved:{signature,key:uid()};try{sessionStorage.setItem(storageKey+':request',JSON.stringify(requestKey.current));}catch{}}
  submitting.current=true;try{if(!await confirmAction('使用 '+model+' 提交 '+(product?cleanScenes.length:1)+' 个任务，将发送描述'+(asset?'和参考图':'')+'，冻结 '+cost+' 测试积分。继续生成？'))return;const r=await act(()=>api(product?'/jobs/batch':'/jobs',body,'POST',requestKey.current.key),'已开始创作');setFilter('all');setSelected(r.jobs[0]?.id);requestKey.current=null;try{sessionStorage.removeItem(storageKey+':request');}catch{}}catch{}finally{submitting.current=false;}
 }
 async function example(value){if(text.trim()&&text!==value&&!await confirmAction('用这个灵感替换当前描述？'))return;patch({text:value});promptRef.current?.focus();}
 function reuse(){if(job.params.canvasId&&(job.params.assetIds?.length||job.params.generatedRefs?.length)){ctx.openCanvas(pid,job.params.canvasId);return;}patch({text:job.prompt,...(job.params?.size?{size:job.params.size}:{}),asset:job.params.assetId||assets.find(a=>a.mime.startsWith('image/')&&job.params.assetIds?.includes(a.id))?.id||'',...(kind==='video'?{duration:job.params.duration,ratio:job.params.ratio,resolution:capability?.resolutions.includes(job.params.resolution)?job.params.resolution:'auto'}:{})});promptRef.current?.focus();notify('已填入描述，可修改后再生成');}
 return <div className={'creator-page creator-'+kind}>
 <CreatorHeading title={mode} subtitle={info.subtitle}><div className="creator-session"><span/>草稿保留在当前浏览器</div></CreatorHeading>
 <div className="creator-layout">
 <form className="creator-composer" onSubmit={submit} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.requestSubmit();}}}>
 <div className="composer-top"><span><Icon size={17}/>{product?'商品与场景':'创作描述'}</span><span className="subtle">{'开始构思'}</span></div>
 {product&&<ReferencePicker assets={assets} value={asset} onChange={asset=>patch({asset})} upload={ctx.upload} required busy={pending>0}/>}
 <label className="prompt-label" htmlFor="creation-prompt">{info.label}</label>
 <div className="prompt-editor"><textarea ref={promptRef} id="creation-prompt" required maxLength={4000} value={text} onChange={e=>patch({text:e.target.value})} placeholder={info.placeholder}/><span>{text.length} / 4000</span></div>
 {!!info.examples.length&&<div className="inspiration"><span>试试</span>{info.examples.map(([label,value])=><button type="button" key={label} onClick={()=>example(value)}>{label}<ArrowUpRight size={11}/></button>)}</div>}
 {modelOptions.length>1&&<label className="creator-model-picker">使用模型<select value={model} onChange={e=>patch({model:e.target.value})}>{modelOptions.map(m=><option key={m.id} value={m.id}>{m.id}</option>)}</select></label>}
 {!product&&(kind==='image'||model==='MiniMax-H3')&&<ReferencePicker assets={assets} value={asset} onChange={asset=>patch({asset})} upload={ctx.upload} busy={pending>0}/>}
 {product&&<section className="scene-editor"><div className="creator-label"><span>场景<small>{scenes.length} / 4</small></span>{scenes.length<4&&<button type="button" className="quiet-button" onClick={()=>patch({scenes:[...scenes,'']})}><Plus size={13}/>添加场景</button>}</div>{scenes.map((scene,i)=><div className="scene-input" key={i}><span>{String(i+1).padStart(2,'0')}</span><textarea aria-label={`场景 ${i+1}`} required maxLength={1000} value={scene} placeholder="描述背景、光线和构图…" onChange={e=>patch({scenes:scenes.map((s,n)=>n===i?e.target.value:s)})}/><button type="button" aria-label={`删除场景 ${i+1}`} disabled={scenes.length===1} onClick={()=>patch({scenes:scenes.filter((_,n)=>n!==i)})}><X size={14}/></button></div>)}<small>{tooLong?'商品描述与单个场景合计过长，请精简至 4000 字以内。':'生成后请核对商品外形与标识。'}</small></section>}
 {kind==='image'&&<ImageSizes sizes={sizes} value={size} onChange={size=>patch({size})}/>}
 {kind==='video'&&<><Choices label="画面比例" value={ratio} onChange={ratio=>patch({ratio})} options={[["auto","自动",null,`默认 ${selectedCapability?.defaults.ratio||'16:9'}`],...(selectedCapability?.ratios||[]).map(r=>[r,r,r.replace(':','/')])]}/>
 <div className="video-settings-grid"><label>视频时长<select aria-label="视频时长" value={duration} onChange={e=>patch({duration:e.target.value==='auto'?'auto':Number(e.target.value)})}><option value="auto">自动 · {selectedCapability?.defaults.duration||5} 秒</option>{selectedCapability?.durations?.map(n=><option key={n} value={n}>{n} 秒</option>)}</select></label><label>清晰度<select aria-label="视频清晰度" value={resolution} onChange={e=>patch({resolution:e.target.value})}><option value="auto">自动 · {selectedCapability?.defaults.resolution||'768P'}</option>{selectedCapability?.resolutions?.map(r=><option key={r} value={r}>{r}</option>)}</select></label></div><p className="creator-option-note">自动采用标注的默认参数，实际成片以上游返回为准。</p></>}

 <details className="creator-settings"><summary><SlidersHorizontal size={14}/>生成设置与积分规则<span>{model||'待配置'}</span></summary><div><p>模型：{model||'尚未配置'}{kind==='image'?` · ${size}`:''}</p>{kind==='video'&&<p>清晰度与时长按所选参数请求；不同参数的上游费用可能不同，测试积分按任务计算。</p>}<p>提交后冻结 {cost} 测试积分，成功扣减，明确失败退回；结果未知时保留冻结等待核对。</p></div></details>
 <div className="composer-submit"><div><span>{product?`${cleanScenes.length} 张图片`:'本次创作'}</span><strong>{cost} <small>测试积分</small></strong></div><button className="create-button" type="submit" disabled={pending>0||!valid||!model||!pid}>{pending?<LoaderCircle size={16} className="spin"/>:<Sparkles size={16}/>} {pending?'正在提交…':product?`生成 ${cleanScenes.length} 个场景`:kind==='video'?'生成视频':'生成图片'}<ArrowUpRight size={16}/></button><div className="submit-note"><span>{cost>available?'可用积分不足':`可用 ${available} 积分`}</span><span>⌘ / Ctrl + Enter</span></div></div>
 </form>
 <section className="creator-output" aria-label={'作品预览'}>
 <div className="output-toolbar"><div className="output-tabs"><button aria-pressed={filter==='all'} className={filter==='all'?'active':''} onClick={()=>setFilter('all')}>{'最近创作'}</button><button aria-pressed={filter==='done'} className={filter==='done'?'active':''} onClick={()=>setFilter('done')}>已完成</button></div><button className="quiet-button" onClick={()=>setActive('创作历史')}>全部历史<ArrowUpRight size={14}/></button></div>
 {!job?<div className="creator-empty"><div className="empty-art"><Icon size={40} strokeWidth={1}/><span className="empty-spark"><Plus size={17}/></span></div><h2>{'为你的下一件作品留个位置'}</h2><p>{product?'添加商品图片，写下场景，开始第一组创作。':'写下你的想法，作品将在这里呈现。'}</p><span>{kind==='video'?'文字或图片 → 镜头':product?'商品 → 场景 → 图片':'灵感 → 描述 → 作品'}</span></div>:<>
 <div className="preview-stage">
 {job.status==='succeeded'?(job.assets?.length?job.assets.map(a=><div className="preview-media" key={a.id}>{a.mime.startsWith('video/')?<video key={a.id} src={a.url} controls preload="metadata"/>:<img src={a.url} alt={a.name}/>}</div>):<div className="creation-state"><ImageIcon size={30}/><h3>作品已移入回收站</h3><button className="quiet-button" onClick={()=>setActive('资产库')}>前往资产库恢复</button></div>):<JobState job={job} api={api} action={action}/>}
 </div>
 <div className="preview-caption"><div><span className={'creation-status '+job.status}><i/>{statusText[job.status]}</span><span className="subtle">{new Date(job.created_at).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span></div><div className="preview-actions">{job.assets?.map(a=><React.Fragment key={a.id}><a href={a.downloadUrl} download className="preview-download"><Download size={14}/>下载</a><MediaCopyActions asset={a}/></React.Fragment>)}{!product&&<button className="quiet-button" onClick={reuse}><RotateCcw size={13}/>{job.params.canvasId&&(job.params.assetIds?.length||job.params.generatedRefs?.length)?'返回原画布':'复用描述'}</button>}{job.assets?.some(a=>a.mime.startsWith('image/'))&&<button className="quiet-button" onClick={()=>{setReference(job.assets.find(a=>a.mime.startsWith('image/')).id);setActive('AI 图片');}}>做个变体<ArrowUpRight size={13}/></button>}{job.assets?.[0]&&<button className="quiet-button" onClick={()=>ctx.sendToCanvas(job.assets[0])}>送入新画布<ArrowUpRight size={13}/></button>}</div></div>
 <details className="preview-description"><summary>创作描述与详情</summary><p>{job.prompt}</p><small>{job.model} · {job.cost} 测试积分 · {job.kind==='video'?`${job.params?.ratio||'16:9'} · ${job.params?.resolution||'768P'} · ${job.params?.duration||5} 秒`:job.params?.size==='auto'?'自动尺寸':job.model==='gpt-image-2'?'请求尺寸 '+(job.params?.size||'1024x1024'):job.params?.size||'创作计划'}</small></details>
 <div className="creation-filmstrip"><div className="filmstrip-heading"><span>{'当前项目'} · {list.length}</span><div><button aria-label="上一个作品" disabled={index<=0} onClick={()=>setSelected(list[index-1].id)}><ArrowLeft size={15}/></button><button aria-label="下一个作品" disabled={index>=list.length-1} onClick={()=>setSelected(list[index+1].id)}><ArrowRight size={15}/></button></div></div><div className="filmstrip-items" ref={strip}>{list.map((j,i)=><button key={j.id} className={j.id===job.id?'selected':''} aria-label={`查看第 ${i+1} 个${'作品'}：${statusText[j.status]}`} aria-pressed={j.id===job.id} onClick={()=>setSelected(j.id)}>{j.assets?.[0]?.mime.startsWith('image/')?<img src={j.assets[0].url} alt=""/>:j.assets?.[0]?.mime.startsWith('video/')?<video preload="metadata" muted src={j.assets[0].url+'#t=0.1'}/>:['running','queued'].includes(j.status)?<LoaderCircle size={19} className="spin"/>:<Icon size={21}/>}<span className={j.status}>{j.status==='succeeded'?String(i+1).padStart(2,'0'):statusText[j.status].split(' · ')[0]}</span></button>)}</div></div>
 </>}
 </section></div></div>
}
