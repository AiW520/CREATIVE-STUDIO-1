import React,{useState,useEffect} from 'react';
import {RefreshCw,CheckCircle2,AlertCircle,Save} from 'lucide-react';

function ModelCenter({api,refresh}){
 const [catalog,setCatalog]=useState(null),[busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[failed,setFailed]=useState(false);
 async function request(path='',body=undefined,method='GET',message=''){
  setBusy(path||'load');setFailed(false);setNotice('');
  try{
   const result=await api('/admin/models'+path,body,method);
   if(result.catalog){
    setCatalog(result.catalog);
    if(method!=='GET')await refresh();
   }
   setNotice(message);
  }catch(e){setNotice(e.message);setFailed(true);}finally{setBusy('');}
 }
 const load=()=>request();
 useEffect(()=>{load();},[]);
 const sync=()=>request('/sync',{},'POST','已从 tuzi-api 获取最新模型');
 const toggle=model=>request('/'+encodeURIComponent(model.id),{enabled:!model.enabled},'PATCH',model.id+(model.enabled?' 已停用':' 已启用'));
 const test=model=>request('/test',{model:model.id},'POST',model.id+' 已在网关目录中找到，未调用生成接口');
 function saveDefaults(e){
  e.preventDefault();
  return request('/defaults',Object.fromEntries(new FormData(e.currentTarget)),'PATCH','默认模型已保存，新的任务立即生效');
 }
 if(!catalog)return <section className="panel model-center"><div className="actions"><h2>模型中心</h2><button className="secondary-btn" onClick={load} disabled={!!busy}><RefreshCw size={14}/>加载模型目录</button></div>{notice&&<p role="alert" className="task-error">{notice}</p>}</section>;
 const kindNames={agent:'智能导演 / 文本',image:'图片生成与编辑',video:'视频生成'},models=catalog.models||[];
 return <section className="panel model-center">
  <div className="actions"><div><h2>模型中心</h2><p className="hint">模型目录来自 tuzi-api。Studio 只开放已启用且通过能力配置的模型。</p></div><button className="secondary-btn" onClick={sync} disabled={!!busy}><RefreshCw size={14}/>{busy==='/sync'?'正在同步':'从 tuzi-api 同步'}</button></div>
  {notice&&<p role={failed?"alert":"status"} className={failed?"task-error":"model-center-notice"}>{failed?<AlertCircle size={14}/>:<CheckCircle2 size={14}/>}{notice}</p>}
  <form className="model-defaults" onSubmit={saveDefaults}><h3>默认模型</h3><div className="model-default-grid">{['agent','image','video'].map(kind=>{const options=models.filter(m=>m.kind===kind&&m.enabled&&m.available&&(kind==='agent'||m.capability));return <label key={kind}>{kindNames[kind]}<select name={kind} defaultValue={catalog.defaults?.[kind]||''} key={catalog.defaults?.[kind]} disabled={!!busy||!options.length} required><option value="" disabled>未配置</option>{options.map(m=><option key={m.id} value={m.id}>{m.id}</option>)}</select></label>;})}</div><button className="secondary-btn" disabled={!!busy}><Save size={14}/>{busy==='/defaults'?'保存中':'保存默认模型'}</button></form>
  <div className="model-list"><h3>已发现模型 <small>{models.length} 个</small></h3>{models.length?models.map(model=><div className={'model-row '+(!model.enabled?'is-disabled':'')} key={model.id}><div className="model-info"><strong>{model.id}</strong><span>{kindNames[model.kind]||model.kind} · {model.source}{model.kind==='agent'?' · 文本对话':model.capability?' · Studio 已适配':' · 需补充能力配置'}{model.available===false?' · 网关当前未返回':''}</span></div><div className="model-actions"><button type="button" className="quiet-button" onClick={()=>test(model)} disabled={!!busy}>检查目录</button><button type="button" className={'model-toggle '+(model.enabled?'on':'')} aria-pressed={model.enabled} onClick={()=>toggle(model)} disabled={!!busy||Object.values(catalog.defaults||{}).includes(model.id)}>{model.enabled?'已启用':'已停用'}</button></div></div>):<p className="hint">尚未获取模型，点击右上角同步。</p>}</div>
  <p className="hint">停用模型不会影响已提交任务。默认模型不能直接停用，需要先切换默认值。供应商 Key、渠道优先级和分组仍在 tuzi-api 管理台维护。</p>
 </section>;
}

export default function MuseSettings({api,config,admin,refresh}){
 const [status,setStatus]=useState(null),[busy,setBusy]=useState(false);
 async function sync(){
  setBusy(true);
  try{setStatus(await api('/muse'));}
  catch(e){setStatus({error:e.message});}
  finally{setBusy(false);}
 }
 useEffect(()=>{sync();},[]);
 return <><section className="panel">
  <h2>{config.provider==='tuzi'?'统一网关 · tuzi-api':'默认创作模型'}</h2>
  <p>导演对话 · <strong>{config.agentModel||'未配置'}</strong></p>
  <p>图片 · <strong>{config.configured?config.imageModel:'未配置'}</strong> · {config.provider==='muse2'?'MUSE-2':'tuzi-api'}</p>
  <p>视频 · <strong>{config.videoModel||'未配置'}</strong></p>
  {config.referenceVideoModel&&<p>原视频参考 · <strong>Seedance 2.5</strong> · 480p 或 720p</p>}
  <p className="hint">这里显示服务器的模型配置。任务进度和实际生成结果可在创作历史中查看。</p>
  {admin&&<><p className="hint">渠道、供应商密钥和模型可用性在 tuzi-api 后台管理。Studio 使用服务端 API Key 调用已配置的默认模型，新增模型还需匹配 Studio 的能力配置。</p>
   {config.gatewayAdminUrl&&<p><a href={config.gatewayAdminUrl} target="_blank" rel="noopener noreferrer">打开 tuzi-api 渠道管理 ↗</a></p>}</>}
 </section>
 {admin&&<ModelCenter api={api} refresh={refresh}/>}
 {(!status||status.enabled||status.error)&&<section className="panel">
  <div className="actions"><h2>独立 Muse 服务</h2>
   <button className="secondary-btn" disabled={!!busy} onClick={sync}><RefreshCw size={14}/>{busy?'正在同步':'检查连接并同步'}</button></div>
  {status&&<>
   <p role="status">Muse · {status.error||(!status.enabled?'服务未启用':status.online?'模型目录已连接':'服务离线')}</p>
   {status.enabled&&<p className="hint">并发上限 {status.concurrency} · 等待上限 {Math.round(status.timeoutMs/1000)} 秒 · 上游额度未知</p>}
   {status.models?.map(m=><p key={m.id}><strong>{m.id}</strong> · {m.kind==='agent'?'导演对话':m.kind==='image'?'图片':'视频'} {m.maxReferences>0&&' · 最多 '+m.maxReferences+' 张参考图'} {m.ratios?.join(' / ')}</p>)}
   {status.online&&<p className="hint">目录连通无法保证账号可用。视频起始画面、时长、画质与比例均由提示词引导，无法精确控制尾帧。</p>}
  </>}
  {admin&&<p className="hint">在服务端 .env 设置 MUSE2_ENABLED、MUSE2_BASE_URL、MUSE2_API_KEY、MUSE2_CONCURRENCY 和 MUSE2_TIMEOUT_MS，重启服务后生效。</p>}
 </section>}</>;
}
