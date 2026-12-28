export function seedImageChannels(store,routing,catalog){
 const imageModels=catalog.models.filter(model=>model.kind==='image').map(model=>model.id);
 const entries=[];
 if(routing.pairs.tuzi?.fingerprint&&routing.pairs.tuzi?.key)entries.push({supplierName:'tuzi-api',name:'主网关',binding:'tuzi',priority:100,models:imageModels});
 if(routing.pairs.imageTuzi?.fingerprint&&routing.pairs.imageTuzi?.key)entries.push({supplierName:'tuzi-api',name:'图片专用网关',binding:'imageTuzi',priority:50,models:[...routing.dedicatedModels]});
 for(const entry of entries){const current=store.get('SELECT id,models_locked FROM image_channels WHERE binding=?',entry.binding);if(!current)store.upsertChannel({enabled:true,weight:1,concurrency:4,cooldown:60,mode:'both',...entry});else if(!current.models_locked)store.run('UPDATE image_channels SET models=? WHERE id=?',JSON.stringify(entry.models),current.id);}
}
export function imageChannelPlan(store,routing,model,reserved=new Map()){
 const rows=store.all(`SELECT c.*,s.enabled supplier_enabled FROM image_channels c JOIN image_suppliers s ON s.id=c.supplier WHERE c.enabled=1 AND s.enabled=1 ORDER BY c.priority,c.name`);
 const seen=new Set(),candidates=[];
 for(const row of rows){let models;try{models=JSON.parse(row.models);}catch{models=[];}if(!models.includes(model)||!routing.pairs[row.binding]?.fingerprint||!routing.pairs[row.binding]?.key||row.retry_at>Date.now())continue;
  const fp=routing.pairs[row.binding].fingerprint,load=Number(store.get("SELECT count(*) count FROM jobs WHERE kind='image' AND status IN ('queued','running') AND provider_endpoint=?",fp)?.count||0)+(reserved.get(fp)||0);if(seen.has(fp))continue;seen.add(fp);candidates.push({id:row.id,binding:row.binding,provider:'tuzi',fingerprint:fp,priority:row.priority,load,concurrency:row.concurrency});}
 candidates.sort((a,b)=>a.priority-b.priority||a.load-b.load||a.id.localeCompare(b.id));
 const primary=candidates[0]||null;if(primary){reserved.set(primary.fingerprint,(reserved.get(primary.fingerprint)||0)+1);for(const candidate of candidates){delete candidate.load;delete candidate.concurrency;}}
 return {candidates,primary};
}

export function channelView(store,routing){
 return store.channelRows().map(row=>({
  ...row,models:JSON.parse(row.models||'[]'),keyConfigured:Boolean(routing.pairs[row.binding]?.key),
  endpointConfigured:Boolean(routing.pairs[row.binding]?.fingerprint),cooldown:row.cooldown,coolingDown:row.retry_at>Date.now(),
  route:row.binding==='imageTuzi'?'图片专用':'主网关'
 }));
}

export function imageMetrics(store){
 const rows=store.all(`SELECT status,COUNT(*) count FROM jobs WHERE kind='image' AND status IN ('succeeded','failed','cancelled','uncertain') AND julianday(created_at)>=julianday('now','-7 days') GROUP BY status`);
 const counts=Object.fromEntries(rows.map(row=>[row.status,Number(row.count)]));
 const success=counts.succeeded||0,failed=counts.failed||0,uncertain=counts.uncertain||0,total=success+failed+uncertain;
 const byChannel=store.all(`SELECT c.id,c.name,COUNT(*) total,SUM(CASE WHEN j.status='succeeded' THEN 1 ELSE 0 END) succeeded,SUM(CASE WHEN j.status='failed' THEN 1 ELSE 0 END) failed FROM image_routes r JOIN image_channels c ON c.id=r.channel JOIN jobs j ON j.id=r.job_id WHERE j.kind='image' AND j.status IN ('succeeded','failed') AND julianday(j.created_at)>=julianday('now','-7 days') GROUP BY c.id,c.name`).map(row=>({...row,rate:Number(row.total)?Number((row.succeeded/row.total*100).toFixed(2)):null}));
 return {window:'7d',total,success,failed,uncertain,excludedCancelled:counts.cancelled||0,rate:total?Number((success/total*100).toFixed(2)):null,target:95,byChannel};
}
