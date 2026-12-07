import React,{useEffect,useRef,useState} from 'react';
import {ArrowUpRight,ArrowLeft,ArrowRight,ImagePlus,Image as ImageIcon,Video,Bot,Package,Plus,X,Download,Sparkles,LoaderCircle,Check,SlidersHorizontal,RotateCcw} from 'lucide-react';
import './creator.css';

const statusText={queued:'排队中',running:'正在创作',succeeded:'已完成',failed:'生成失败 · 积分已退回',cancelled:'已取消',uncertain:'待核对 · 积分冻结中'};
const pageInfo={
 'AI 图片':{icon:ImageIcon,subtitle:'把脑海里的画面，变成作品。',label:'想创作什么画面？',placeholder:'描述主体、环境和光线，也可以添加一张参考图…',examples:[['产品摄影','一只奶油白陶瓷花瓶，浅绿色桌面，柔和窗光，极简产品摄影，无文字。'],['杂志人像','复古杂志风格人像，暖色胶片质感，自然神态，浅灰色背景，柔和侧光。'],['空间灵感','安静的日式书房，木质书桌与纸灯，午后的光落在地板上，建筑摄影。']]},
 'AI 视频':{icon:Video,subtitle:'描述一个镜头，让灵感动起来。',label:'这个镜头发生了什么？',placeholder:'描述主体的动作、镜头运动和画面氛围…',examples:[['产品短片','一只白色陶瓷花瓶放在木桌上，窗帘轻轻摆动，镜头缓慢推进，温暖自然光，无文字。'],['自然风景','清晨薄雾中的山谷，云雾缓慢流动，镜头平稳向前，柔和晨光，电影感。'],['城市日常','雨后的城市街角，行人撑伞经过，镜头固定，路面倒映暖色灯光，安静的生活感。']]},
 '创作 Agent':{icon:Bot,subtitle:'说出目标，一起把想法变成创作计划。',label:'这次想完成什么？',placeholder:'例如：为一款香氛策划 3 张社交媒体图片，风格简洁自然…',examples:[['品牌视觉','为一个自然风格的香氛品牌规划 3 张社交媒体图片：主视觉、生活场景和质感细节。'],['内容策划','规划 2 张关于城市慢生活的封面图片，构图简洁，色彩温暖，不要文字。'],['产品上新','为一只极简陶瓷花瓶规划 3 张新品图片，包含主图、场景图和细节图。']]},
 '商品工作室':{icon:Package,subtitle:'一个商品，多种场景。',label:'哪些商品细节需要保留？',placeholder:'描述商品材质、颜色、造型，以及必须保留的细节…',examples:[]}
};
const scenePresets=['白色背景，干净的电商主图','自然窗光，简洁的生活场景','近景特写，展示材质与细节'];
const defaults={text:'',size:'1024x1024',asset:'',duration:5,ratio:'16:9',scenes:scenePresets.slice(0,2)};
function useDraft(key){
 const [draft,setDraft]=useState(()=>{try{const saved=JSON.parse(sessionStorage.getItem(key));return {...defaults,...saved,scenes:Array.isArray(saved?.scenes)&&saved.scenes.length?saved.scenes:defaults.scenes};}catch{return {...defaults};}});
 useEffect(()=>{try{sessionStorage.setItem(key,JSON.stringify(draft));}catch{}},[draft,key]);
 return [draft,patch=>setDraft(d=>({...d,...patch}))];
}
export function CreatorHeading({title,subtitle,children}){return <header className="creator-heading"><div><h1>{title}<span className="creator-dot"/></h1><p>{subtitle}</p></div>{children}</header>}
function Choices({label,value,onChange,options}){return <fieldset className="creator-choices"><legend>{label}</legend><div>{options.map(([v,name,shape])=><button type="button" key={v} aria-pressed={value===v} className={value===v?'chosen':''} onClick={()=>onChange(v)}>{shape&&<i style={{aspectRatio:shape}}/>}{name}</button>)}</div></fieldset>}
function ReferencePicker({assets,value,onChange,upload,required,busy}){
 const [open,setOpen]=useState(false);const file=useRef();const chosen=assets.find(a=>a.id===value);const images=assets.filter(a=>a.mime.startsWith('image/'));
 return <section className="creator-reference"><div className="creator-label"><span>{required?'商品参考图':'参考图'}<small>{required?'必选':'可选'}</small></span>{value&&<button type="button" className="quiet-button" onClick={()=>onChange('')}>移除</button>}</div>
 <input ref={file} hidden type="file" aria-label="上传参考图" accept="image/png,image/jpeg,image/webp" onChange={async e=>{const selected=e.target.files[0];e.target.value='';try{const a=await upload(selected);if(a)onChange(a.id);}catch{}}}/>
 {value?<div className="reference-selected"><img src={'/api/assets/'+value+'/file'} alt="已选择的参考图"/><div><strong>{chosen?.name||'已选参考图'}</strong><button type="button" className="quiet-button" onClick={()=>setOpen(!open)}>更换参考图</button></div></div>:<button type="button" className="reference-drop" disabled={busy} onClick={()=>file.current?.click()}><ImagePlus size={21}/><span>上传{required?'商品':'参考'}图片<small>PNG、JPG、WebP · 最大 20 MB</small></span><Plus size={16}/></button>}
 <div className="reference-links"><button type="button" className="quiet-button" onClick={()=>setOpen(!open)} aria-expanded={open}>{open?'收起资产':'从资产库选择'}{!open&&<ArrowUpRight size={13}/>}</button>{value&&<button type="button" className="quiet-button" disabled={busy} onClick={()=>file.current?.click()}>上传新图片</button>}</div>
 {open&&<div className="reference-library">{images.length?images.map(a=><button type="button" key={a.id} title={a.name} aria-label={'选择参考图：'+a.name} aria-pressed={value===a.id} onClick={()=>{onChange(a.id);setOpen(false);}}><img src={a.url} alt={a.name}/>{value===a.id&&<Check size={16}/>}</button>):<p>还没有图片，先上传一张吧。</p>}</div>}
 </section>
}
function JobState({job,action,api}){
 const working=['queued','running'].includes(job.status);
 return <div className={'creation-state '+job.status}>{working?<LoaderCircle className="spin" size={30}/>:<RotateCcw size={28}/>}<h3>{statusText[job.status]}</h3><p>{working?'可以继续构思，作品完成后会自动出现在这里。':job.status==='uncertain'?'结果还需要核对，系统不会自动重复生成。':'调整想法后，可以开始一次新的创作。'}</p>{job.error&&<details><summary>查看原因</summary><p>{job.error}</p></details>}{job.status==='queued'&&<button className="quiet-button" onClick={()=>action(()=>api('/jobs/'+job.id+'/cancel',{}))}>取消排队</button>}{job.status==='uncertain'&&<button className="secondary-btn" onClick={()=>action(()=>api('/jobs/'+job.id+'/resume',{}),'已尝试恢复结果查询')}>恢复结果查询</button>}</div>
}
export default function Creator(ctx){
 const {mode,pid,state,config,jobs,assets,reference,setReference,setActive,pending,act,action,notify,api,uid,confirmAction,planSummary}=ctx;
 const product=mode==='商品工作室',kind=mode==='AI 视频'?'video':mode==='创作 Agent'?'agent':'image';const info=pageInfo[mode],Icon=info.icon;
 const storageKey=`muse:creator:${state.user.id}:${pid}:${mode}`;const [draft,patch]=useDraft(storageKey);const {text,size,asset,duration,ratio,scenes}=draft;
 const [selected,setSelected]=useState(''),[filter,setFilter]=useState('all');const promptRef=useRef();const requestKey=useRef(null),submitting=useRef(false);
 useEffect(()=>{if(reference){patch({asset:reference});setReference('');}},[reference]);
 const list=jobs.filter(j=>j.kind===kind&&(filter!=='done'||j.status==='succeeded'));
 const job=list.find(j=>j.id===selected)||list[0],index=list.findIndex(j=>j.id===job?.id),model=config[kind+'Model'];
 const cleanScenes=scenes.map(s=>s.trim()).filter(Boolean),cost=config.prices[kind]*(product?cleanScenes.length:1),available=state.user.credits-state.user.held;
 const productPrompt=scene=>`商品要求：${text}\n场景：${scene}\n尽量保留参考图片中的商品外形、材质、标识和颜色。`;
 const tooLong=product&&cleanScenes.some(scene=>productPrompt(scene).length>4000);
 const valid=text.trim()&&!tooLong&&(!product||(asset&&cleanScenes.length===scenes.length))&&cost<=available;
 async function submit(e){e.preventDefault();if(submitting.current||pending||!valid||!model||!pid)return;
  const body=product?{projectId:pid,items:cleanScenes.map(s=>({prompt:productPrompt(s),assetId:asset,size})),expectedCost:cost}:{kind,projectId:pid,prompt:text,size,assetId:kind==='image'?asset:undefined,duration,ratio,expectedCost:cost};
  const signature=JSON.stringify(body);if(requestKey.current?.signature!==signature){let saved;try{saved=JSON.parse(sessionStorage.getItem(storageKey+':request'));}catch{}requestKey.current=saved?.signature===signature?saved:{signature,key:uid()};try{sessionStorage.setItem(storageKey+':request',JSON.stringify(requestKey.current));}catch{}}
  submitting.current=true;try{const r=await act(()=>api(product?'/jobs/batch':'/jobs',body,'POST',requestKey.current.key),'已开始创作');setFilter('all');setSelected(r.jobs[0]?.id);requestKey.current=null;try{sessionStorage.removeItem(storageKey+':request');}catch{}}catch{}finally{submitting.current=false;}
 }
 async function example(value){if(text.trim()&&text!==value&&!await confirmAction('用这个灵感替换当前描述？'))return;patch({text:value});promptRef.current?.focus();}
 function reuse(){patch({text:job.prompt,...(job.params?.size?{size:job.params.size}:{}),...(kind==='image'?{asset:job.params.assetId||''}:{}),...(kind==='video'?{duration:job.params.duration,ratio:job.params.ratio}:{})});promptRef.current?.focus();notify('已填入描述，可修改后再生成');}
 return <div className={'creator-page creator-'+kind}>
 <CreatorHeading title={mode} subtitle={info.subtitle}><div className="creator-session"><span/>草稿保留在当前浏览器</div></CreatorHeading>
 <div className="creator-layout">
 <form className="creator-composer" onSubmit={submit} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();e.currentTarget.requestSubmit();}}}>
 <div className="composer-top"><span><Icon size={17}/>{product?'商品与场景':kind==='agent'?'创作简报':'创作描述'}</span><span className="subtle">{kind==='agent'?'01 / 规划':'开始构思'}</span></div>
 {product&&<ReferencePicker assets={assets} value={asset} onChange={asset=>patch({asset})} upload={ctx.upload} required busy={pending>0}/>}
 <label className="prompt-label" htmlFor="creation-prompt">{info.label}</label>
 <div className="prompt-editor"><textarea ref={promptRef} id="creation-prompt" required maxLength={4000} value={text} onChange={e=>patch({text:e.target.value})} placeholder={info.placeholder}/><span>{text.length} / 4000</span></div>
 {!!info.examples.length&&<div className="inspiration"><span>试试</span>{info.examples.map(([label,value])=><button type="button" key={label} onClick={()=>example(value)}>{label}<ArrowUpRight size={11}/></button>)}</div>}
 {kind==='image'&&!product&&<ReferencePicker assets={assets} value={asset} onChange={asset=>patch({asset})} upload={ctx.upload} busy={pending>0}/>}
 {product&&<section className="scene-editor"><div className="creator-label"><span>场景<small>{scenes.length} / 4</small></span>{scenes.length<4&&<button type="button" className="quiet-button" onClick={()=>patch({scenes:[...scenes,'']})}><Plus size={13}/>添加场景</button>}</div>{scenes.map((scene,i)=><div className="scene-input" key={i}><span>{String(i+1).padStart(2,'0')}</span><textarea aria-label={`场景 ${i+1}`} required maxLength={1000} value={scene} placeholder="描述背景、光线和构图…" onChange={e=>patch({scenes:scenes.map((s,n)=>n===i?e.target.value:s)})}/><button type="button" aria-label={`删除场景 ${i+1}`} disabled={scenes.length===1} onClick={()=>patch({scenes:scenes.filter((_,n)=>n!==i)})}><X size={14}/></button></div>)}<small>{tooLong?'商品描述与单个场景合计过长，请精简至 4000 字以内。':'生成后请核对商品外形与标识。'}</small></section>}
 {kind==='image'&&<Choices label="画面比例" value={size} onChange={size=>patch({size})} options={[["1024x1024","1:1","1"],["1024x1536","2:3","2/3"],["1536x1024","3:2","3/2"]]}/>}
 {kind==='video'&&<><Choices label="画面比例" value={ratio} onChange={ratio=>patch({ratio})} options={[["16:9","16:9","16/9"],["9:16","9:16","9/16"],["1:1","1:1","1"]]}/><label className="duration-row">视频时长<div><input aria-label="视频时长（秒）" type="number" min="4" max="15" required value={duration} onChange={e=>patch({duration:e.target.value===''?'':Number(e.target.value)})}/><span>秒</span></div></label></>}
 {kind==='agent'&&<div className="agent-steps"><span className="current"><i>1</i>描述目标</span><span><i>2</i>确认计划</span><span><i>3</i>生成图片</span></div>}
 <details className="creator-settings"><summary><SlidersHorizontal size={14}/>生成设置与积分规则<span>{model||'待配置'}</span></summary><div><p>模型：{model||'尚未配置'}{kind==='image'?` · ${size}`:''}</p>{kind==='video'&&<p>按 768P 档位请求。实际分辨率与时长以上游文件为准。</p>}<p>提交后冻结 {cost} 测试积分，成功扣减，明确失败退回；结果未知时保留冻结等待核对。</p>{kind==='agent'&&<p>本次仅生成计划。执行图片前会再次确认预算。</p>}</div></details>
 <div className="composer-submit"><div><span>{kind==='agent'?'生成计划':product?`${cleanScenes.length} 张图片`:'本次创作'}</span><strong>{cost} <small>测试积分</small></strong></div><button className="create-button" type="submit" disabled={pending>0||!valid||!model||!pid}>{pending?<LoaderCircle size={16} className="spin"/>:<Sparkles size={16}/>} {pending?'正在提交…':kind==='agent'?'生成创作计划':product?`生成 ${cleanScenes.length} 个场景`:kind==='video'?'生成视频':'生成图片'}<ArrowUpRight size={16}/></button><div className="submit-note"><span>{cost>available?'可用积分不足':`可用 ${available} 积分`}</span><span>⌘ / Ctrl + Enter</span></div></div>
 </form>
 <section className="creator-output" aria-label={kind==='agent'?'创作计划':'作品预览'}>
 <div className="output-toolbar"><div className="output-tabs"><button aria-pressed={filter==='all'} className={filter==='all'?'active':''} onClick={()=>setFilter('all')}>{kind==='agent'?'创作计划':'最近创作'}</button><button aria-pressed={filter==='done'} className={filter==='done'?'active':''} onClick={()=>setFilter('done')}>已完成</button></div><button className="quiet-button" onClick={()=>setActive('创作历史')}>全部历史<ArrowUpRight size={14}/></button></div>
 {!job?<div className="creator-empty"><div className="empty-art"><Icon size={40} strokeWidth={1}/><span className="empty-spark"><Plus size={17}/></span></div><h2>{kind==='agent'?'下一次创作，从一个想法开始':'为你的下一件作品留个位置'}</h2><p>{product?'添加商品图片，写下场景，开始第一组创作。':kind==='agent'?'描述目标，我会把它拆成可执行的图片计划。':'写下你的想法，作品将在这里呈现。'}</p><span>{kind==='video'?'文字 → 镜头':kind==='agent'?'想法 → 计划 → 作品':product?'商品 → 场景 → 图片':'灵感 → 描述 → 作品'}</span></div>:<>
 <div className="preview-stage">
 {job.status==='succeeded'?(kind==='agent'?<div className="creator-plan"><div className="plan-heading"><span><Bot size={18}/>你的创作计划</span><small>{job.result?.plan?.length||0} 个画面</small></div><h2>{job.result?planSummary(job.result):'计划已生成'}</h2>{job.result?.plan?.map((p,i)=><article key={i}><span>{String(i+1).padStart(2,'0')}</span><div><h3>{p.title}</h3><p>{p.prompt}</p></div></article>)}{job.result?.plan?.length>0&&<button className="create-button" disabled={pending>0} onClick={async()=>{const cost=job.result.plan.length*config.prices.image;if(await confirmAction(`执行 ${job.result.plan.length} 张图片，冻结 ${cost} 测试积分？`))action(()=>api(`/jobs/${job.id}/execute`,{expectedCost:cost}),'计划已提交；生成图片可在 AI 图片中查看');}}><Sparkles size={15}/>执行计划 · {job.result.plan.length*config.prices.image} 积分<ArrowUpRight size={16}/></button>}<button className="quiet-button" onClick={()=>setActive('AI 图片')}>查看生成的图片<ArrowUpRight size={13}/></button></div>:job.assets?.length?job.assets.map(a=><div className="preview-media" key={a.id}>{a.mime.startsWith('video/')?<video key={a.id} src={a.url} controls preload="metadata"/>:<img src={a.url} alt={a.name}/>}</div>):<div className="creation-state"><ImageIcon size={30}/><h3>作品已移入回收站</h3><button className="quiet-button" onClick={()=>setActive('资产库')}>前往资产库恢复</button></div>):<JobState job={job} api={api} action={action}/>}
 </div>
 <div className="preview-caption"><div><span className={'creation-status '+job.status}><i/>{statusText[job.status]}</span><span className="subtle">{new Date(job.created_at).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span></div><div className="preview-actions">{job.assets?.map(a=><a key={a.id} href={a.downloadUrl} download className="preview-download"><Download size={14}/>下载</a>)}{!product&&<button className="quiet-button" onClick={reuse}><RotateCcw size={13}/>复用描述</button>}{job.assets?.some(a=>a.mime.startsWith('image/'))&&<button className="quiet-button" onClick={()=>{setReference(job.assets.find(a=>a.mime.startsWith('image/')).id);setActive('AI 图片');}}>做个变体<ArrowUpRight size={13}/></button>}</div></div>
 <details className="preview-description"><summary>创作描述与详情</summary><p>{job.prompt}</p><small>{job.model} · {job.cost} 测试积分 · {job.params?.size||job.params?.ratio||'创作计划'}</small></details>
 <div className="creation-filmstrip"><div className="filmstrip-heading"><span>{kind==='agent'?'最近计划':'当前项目'} · {list.length}</span><div><button aria-label="上一个作品" disabled={index<=0} onClick={()=>setSelected(list[index-1].id)}><ArrowLeft size={15}/></button><button aria-label="下一个作品" disabled={index>=list.length-1} onClick={()=>setSelected(list[index+1].id)}><ArrowRight size={15}/></button></div></div><div className="filmstrip-items">{list.map((j,i)=><button key={j.id} className={j.id===job.id?'selected':''} aria-label={`查看第 ${i+1} 个${kind==='agent'?'计划':'作品'}：${statusText[j.status]}`} aria-pressed={j.id===job.id} onClick={()=>setSelected(j.id)}>{j.assets?.[0]?.mime.startsWith('image/')?<img src={j.assets[0].url} alt=""/>:j.assets?.[0]?.mime.startsWith('video/')?<Video size={22}/>:['running','queued'].includes(j.status)?<LoaderCircle size={19} className="spin"/>:<Icon size={21}/>}<span className={j.status}>{j.status==='succeeded'?String(i+1).padStart(2,'0'):statusText[j.status].split(' · ')[0]}</span></button>)}</div></div>
 </>}
 </section></div></div>
}
