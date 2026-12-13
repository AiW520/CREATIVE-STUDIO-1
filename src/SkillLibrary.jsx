import React,{useEffect,useRef,useState} from 'react';
import {ArrowUpRight,ChevronDown,Search,Upload,Workflow,X} from 'lucide-react';
import {templates,skillDocument,editSkillShot} from '../lib/templates.mjs';

const featured=['电影级故事分镜','竖屏短视频广告','产品广告短片','电影海报设计','角色一致性批量出图','图生视频镜头制作'];
const categories=['全部',...new Set(templates.map(t=>t.category))];
const covers={'分镜与故事':'city','短视频与镜头':'road','商品广告':'lake','海报与主视觉':'alpine','角色与场景设定':'forest'};
function cover(t){
 if(/商品海报|产品广告/.test(t.name))return 'product.svg';
 if(/角色一致|单角色/.test(t.name))return 'portrait.svg';
 return (t.name==='图生视频镜头制作'?'landscape':covers[t.category])+'.jpg';
}
function summary(doc){
 const count=kind=>doc.nodes.filter(n=>n.type===kind).length;
 return [count('image')&&count('image')+' 张图',count('video')&&count('video')+' 段视频'].filter(Boolean).join(' · ');
}

function SkillEditor({skill,config,assets,upload,create,close}){
 const dialog=useRef(null),lock=useRef(false);
 const [doc,setDoc]=useState(()=>skillDocument(skill,config));
 const [name,setName]=useState(skill.name),[saving,setSaving]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  const el=dialog.current;
  el.showModal();
  return ()=>el.close();
 },[]);
 const [uploading,setUploading]=useState('');
 const busy=saving||!!uploading;
 const shots=doc.nodes.filter(n=>n.type==='shot');
 const inputs=doc.nodes.filter(n=>['prompt','script','world','style','character','scene','prop','asset'].includes(n.type));
 const images=assets.filter(a=>a.mime.startsWith('image/'));
 const outputs=doc.nodes.filter(n=>['image','video'].includes(n.type));
 const models=[...new Set(outputs.map(n=>n.model||config[n.type+'Model']))];
 const cost=outputs.reduce((total,n)=>total+config.prices[n.type],0);
 function update(id,patch){setDoc(d=>({...d,nodes:d.nodes.map(n=>n.id===id?{...n,...patch}:n)}));}
 async function attach(id,file){
  if(!file||lock.current)return;
  if(!['image/png','image/webp','image/jpeg'].includes(file.type)){
   setError('请选择 PNG、JPG 或 WebP 图片。');return;
  }
  lock.current=true;setUploading(id);setError('');
  try{const asset=await upload(file);update(id,{assetId:asset.id});}
  catch(e){setError(e.message||'图片上传失败，请重试。');}
  finally{lock.current=false;setUploading('');}
 }
 async function submit(e){
  e.preventDefault();
  if(lock.current||!name.trim())return;
  lock.current=true;setSaving(true);setError('');
  try{await create(name.trim(),doc);}
  catch(e){setError(e.message);}
  finally{lock.current=false;setSaving(false);}
 }
 return <dialog className="skill-editor" aria-labelledby="skill-title" ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
  <form onSubmit={submit}>
   <div className="skill-head"><h2 id="skill-title">{skill.name}</h2><button type="button" className="icon-btn" aria-label="关闭流程编辑" disabled={busy} onClick={close}><X size={18}/></button></div>
   <div className="skill-fields"><fieldset disabled={saving}>
    <p>{skill.summary}</p>
    <label>画布名称<input required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
    {inputs.map(n=><div key={n.id}>
     {n.type!=='asset'&&<label>{n.title}<textarea maxLength={1000} rows={3} value={n.text} onChange={e=>update(n.id,{text:e.target.value})}/></label>}
     {['asset','prop','character','scene'].includes(n.type)&&<div className="skill-reference">
      <label>{n.title}参考图<select disabled={!!uploading} value={n.assetId||''} onChange={e=>update(n.id,{assetId:e.target.value})}>
       <option value="">{n.type==='asset'?'运行前需绑定图片':'可选 · 从项目资产选择'}</option>
       {images.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
      <input id={'skill-file-'+n.id} disabled={!!uploading} type="file" hidden accept="image/png,image/jpeg,image/webp"
       onChange={e=>{attach(n.id,e.target.files[0]);e.target.value='';}}/>
      <button type="button" className="secondary-btn" disabled={!!uploading} aria-label={'上传'+n.title+'参考图'}
       onClick={()=>document.getElementById('skill-file-'+n.id).click()}>
       <Upload size={15}/>{uploading===n.id?'上传中':'上传'}
      </button>
      {n.assetId&&<img src={'/api/assets/'+encodeURIComponent(n.assetId)+'/file'} alt={n.title+'参考图'}/>}
     </div>}
    </div>)}
    {shots.length>0&&<section className="skill-shots">
     <h3>分镜脚本 · {shots.length} 镜</h3>
     <p>替换示例镜头，动作会同步到对应的生成提示词。</p>
     {shots.map((n,i)=><div key={n.id}>
      <label>镜头 {i+1} · {n.fields.shotSize}<input required maxLength={80} value={n.title}
       onChange={e=>update(n.id,editSkillShot(n,e.target.value,n.text))}/></label>
      <textarea aria-label={'镜头 '+(i+1)+' 动作'} required rows={2} maxLength={600} value={n.text}
       onChange={e=>update(n.id,editSkillShot(n,n.title,e.target.value))}/>
     </div>)}
    </section>}
    {skill.requiresFrames&&<p>两张图片用作普通参考，无法精确控制首尾帧。</p>}
   </fieldset></div>
   <div className="skill-submit">
    <small>{models.join(' · ')}　{summary(doc)}<br/>创建免费，全部运行预计 {cost} 测试积分。运行前会再次确认。</small>
    <button disabled={busy||!name.trim()} className="generate-btn"><Workflow size={16}/>{saving?'创建中…':'创建并打开画布'}</button>
    {error&&<p role="alert">{error}</p>}
   </div>
  </form>
 </dialog>;
}

export default function SkillLibrary({config,assets,upload,create,busy,needsProject=false}){
 const [expanded,expand]=useState(false),[category,choose]=useState('全部'),[query,search]=useState(''),[skill,select]=useState(null);
 const results=expanded?templates.filter(t=>(category==='全部'||category===t.category)&&
  [t.name,t.category,t.summary].join(' ').toLowerCase().includes(query.toLowerCase().trim())):
  featured.map(name=>templates.find(t=>t.name===name));
 return <section className="skill-library" aria-label="创作 Skills">
  <div className="skill-head">
   <h2>创作 Skills</h2>
   <button className="skill-more" aria-expanded={expanded} onClick={()=>expand(!expanded)}>{expanded?'收起流程':'全部 '+templates.length+' 个流程'}<ChevronDown size={15}/></button>
  </div>
  {expanded&&<div className="skill-tools">
   <label><Search size={16}/><input type="search" aria-label="搜索创作流程" value={query} onChange={e=>search(e.target.value)} placeholder="搜索名称或用途"/></label>
   <div role="group" aria-label="筛选创作流程">{categories.map(c=><button key={c} aria-pressed={c===category} onClick={()=>choose(c)}>{c}</button>)}</div>
  </div>}
  {needsProject&&<p className="hint">请先点击顶部的加号新建项目，再使用创作流程。</p>}
  <div className="skill-grid">{results.map(t=><button key={t.name} className="skill-card" disabled={busy||needsProject} onClick={()=>select(t)} title={t.summary}>
   <img loading="lazy" src={'/studio/'+cover(t)} alt=""/>
   <strong>{t.name}<ArrowUpRight size={15}/></strong>
   <small>{summary(t.document)}</small>
   {expanded&&<span>{t.summary}</span>}
  </button>)}</div>
  {!results.length&&<p role="status">没有匹配的流程。<button className="skill-more" onClick={()=>{choose('全部');search('');}}>清空筛选</button></p>}
  {skill&&<SkillEditor {...{skill,config,assets,upload,create}} close={()=>select(null)}/>}
 </section>;
}
