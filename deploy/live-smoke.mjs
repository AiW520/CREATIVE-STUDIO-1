// Run on test host with its root-only env; never emits credentials.
import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:8787';let cookie;
async function call(path,body,method='POST',key){const r=await fetch(base+'/api'+path,{method:body===undefined?'GET':method,headers:{'Content-Type':'application/json','X-Muse-Request':'1',...(cookie?{cookie}:{}),...(key?{'Idempotency-Key':key}:{})},body:body===undefined?undefined:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const d=await r.json();if(!r.ok)throw new Error(`${r.status}: ${d.error?.message}`);return d;}
await call('/auth/login',{username:process.env.MUSE_ADMIN_USER||process.env.MUSE_ACCESS_USER,password:process.env.MUSE_ADMIN_PASSWORD||process.env.MUSE_ACCESS_PASSWORD});
const config=await call('/config');
const before=await call('/state');
const project=await call('/projects',{name:'验收示例 · 2026-12-07'});
const asset=await call('/assets',{projectId:project.id,name:'上一版真实出图 · 留存样例.png',data:(await readFile('/opt/muse-studio/evidence/smoke.png')).toString('base64')});
const document={nodes:[{id:'prompt',type:'prompt',x:80,y:80,text:'保留参考图片的主要物体，把背景改为淡绿色，柔和自然窗光，高质量产品摄影。'},{id:'reference',type:'asset',x:80,y:340,assetId:asset.id},{id:'image',type:'image',x:450,y:180},{id:'output',type:'output',x:800,y:180}],edges:[{from:'prompt',to:'image'},{from:'reference',to:'image'},{from:'image',to:'output'}]};
const canvas=await call('/canvases',{projectId:project.id,name:'参考图 → 图片编辑 → 结果',document});
const tasks=[];
for(const spec of [
 {kind:'image',prompt:'A small ceramic vase on a pale green tabletop, soft natural window light, minimalist product photography, no text, square composition.',expectedCost:config.prices.image},
 {kind:'agent',prompt:'请仅规划一张极简陶瓷花瓶的商品宣传图片，使用中文解释，图片提示词具体简短。',expectedCost:config.prices.agent},
 {kind:'video',prompt:'A ceramic vase stands on a pale green tabletop. Soft morning light, a slow gentle camera push in, calm minimalist product film. No text.',duration:4,ratio:'16:9',expectedCost:config.prices.video}
]){const r=await call('/jobs',{...spec,projectId:project.id},'POST',randomUUID());tasks.push(...r.jobs);}
const r=await call('/canvases/'+canvas.id+'/run',{version:canvas.version,expectedCost:config.prices.image},'POST',randomUUID());tasks.push(...r.jobs);
console.log(JSON.stringify({event:'submitted',projectId:project.id,canvasId:canvas.id,jobs:tasks.map(j=>({id:j.id,kind:j.kind}))}));
const seen=new Map(),deadline=Date.now()+21*60000;
while(Date.now()<deadline){let complete=true;for(const t of tasks){const j=await call('/jobs/'+t.id);if(seen.get(j.id)!==j.status){seen.set(j.id,j.status);console.log(JSON.stringify({event:'status',id:j.id,kind:j.kind,status:j.status,error:j.error,assets:j.assets.map(a=>({id:a.id,mime:a.mime,bytes:a.bytes})),plan:j.result?.plan?.length}));}if(['queued','running'].includes(j.status))complete=false;Object.assign(t,j);}if(complete)break;await new Promise(r=>setTimeout(r,5000));}
const after=await call('/state');let files=[];for(const t of tasks)for(const a of t.assets||[]){const r=await fetch(base+a.url,{headers:{cookie}});const bytes=Buffer.from(await r.arrayBuffer());if(!r.ok||bytes.length!==a.bytes)throw new Error('asset download failed');files.push({id:a.id,bytes:bytes.length,mime:r.headers.get('content-type')});}
const report={date:new Date().toISOString(),projectId:project.id,canvasId:canvas.id,jobs:tasks.map(j=>({id:j.id,kind:j.kind,status:j.status,error:j.error,assets:j.assets.map(a=>({id:a.id,mime:a.mime,bytes:a.bytes})),planCount:j.result?.plan?.length})),files,balanceBefore:before.user.credits,balanceAfter:after.user.credits,held:after.user.held};
await writeFile('/opt/muse-studio/evidence/r3-live-validation.json',JSON.stringify(report,null,2),{mode:0o600});console.log(JSON.stringify({event:'completed',...report}));
