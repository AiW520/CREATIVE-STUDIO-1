import React,{useState,useEffect} from 'react';
import {RefreshCw} from 'lucide-react';

export default function MuseSettings({api,config,admin}){
 const [status,setStatus]=useState(null),[busy,setBusy]=useState(false);
 async function sync(){
  setBusy(true);
  try{setStatus(await api('/muse'));}
  catch(e){setStatus({error:e.message});}
  finally{setBusy(false);}
 }
 useEffect(()=>{sync();},[]);
 return <><section className="panel">
  <h2>默认创作模型</h2>
  <p>导演对话 · <strong>{config.agentModel||'未配置'}</strong></p>
  <p>图片 · <strong>{config.configured?config.imageModel:'未配置'}</strong> · {config.provider==='muse2'?'MUSE-2':'兔子网关'}</p>
  <p>视频 · <strong>{config.videoModel||'未配置'}</strong></p>
  {config.referenceVideoModel&&<p>原视频参考 · <strong>Seedance 2.5</strong> · 480p 或 720p</p>}
  <p className="hint">这里显示服务器的模型配置。任务进度和实际生成结果可在创作历史中查看。</p>
 </section>
 <section className="panel">
  <div className="actions"><h2>可选服务 · Muse</h2>
   <button className="secondary-btn" disabled={busy} onClick={sync}><RefreshCw size={14}/>{busy?'正在同步':'检查连接并同步'}</button></div>
  {status&&<>
   <p role="status">Muse · {status.error||(!status.enabled?'服务未启用':status.online?'模型目录已连接':'服务离线')}</p>
   {status.enabled&&<p className="hint">并发上限 {status.concurrency} · 等待上限 {Math.round(status.timeoutMs/1000)} 秒 · 上游额度未知</p>}
   {status.models?.map(m=><p key={m.id}><strong>{m.id}</strong> · {m.kind==='agent'?'导演对话':m.kind==='image'?'图片':'视频'} {m.maxReferences>0&&' · 最多 '+m.maxReferences+' 张参考图'} {m.ratios?.join(' / ')}</p>)}
   {status.online&&<p className="hint">目录连通无法保证账号可用。视频起始画面、时长、画质与比例均由提示词引导，无法精确控制尾帧。</p>}
  </>}
  {admin&&<p className="hint">在服务端 .env 设置 MUSE2_ENABLED、MUSE2_BASE_URL、MUSE2_API_KEY、MUSE2_CONCURRENCY 和 MUSE2_TIMEOUT_MS，重启服务后生效。</p>}
 </section></>;
}
