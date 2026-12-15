import {existsSync,readFileSync,writeFileSync,renameSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {MODEL_CAPABILITIES,modelCapabilities} from './model-capabilities.mjs';

export const MODEL_CATALOG_SCHEMA=1;
const KINDS=['agent','image','video'];
const text=(value,max=160)=>typeof value==='string'?value.trim().slice(0,max):'';
export function inferKind(model){
 const id=model.toLowerCase();
 if(modelCapabilities(model,'image')||/(image|dall-e|flux|seedream|midjourney|imagen)/i.test(id))return 'image';
 if(modelCapabilities(model,'video')||/(video|sora|veo|kling|runway|minimax|seedance)/i.test(id))return 'video';
 return 'agent';
}
function entry(id,kind=inferKind(id),extra={}){return {id,kind,enabled:true,available:true,source:'tuzi',capability:Boolean(modelCapabilities(id,kind)),...extra};}
export function normalizeModel(value){
 const id=text(value?.id||value?.name||value,200);if(!id||!/^[\w.:/@+-]+$/.test(id))return null;
 const kind=KINDS.includes(value?.kind)?value.kind:inferKind(id);
 return entry(id,kind,{enabled:value?.enabled!==false,available:value?.available!==false,source:text(value?.source)||'tuzi',capability:Boolean(modelCapabilities(id,kind)),object:text(value?.object,80),ownedBy:text(value?.ownedBy||value?.owned_by,120)});
}
export function defaultCatalog(defaults={}){
 const models=[];
 for(const [kind,id] of Object.entries({agent:defaults.agentModel,image:defaults.imageModel,video:defaults.videoModel}))if(id)models.push(entry(id,kind));
 return {schema:MODEL_CATALOG_SCHEMA,updatedAt:null,defaults:{agent:defaults.agentModel||'',image:defaults.imageModel||'',video:defaults.videoModel||''},models};
}
export function normalizeCatalog(value,defaults={}){
 const base=defaultCatalog(defaults),items=Array.isArray(value?.models)?value.models:[];
 const byId=new Map();
 for(const raw of [...base.models,...items]){const model=normalizeModel(raw);if(model)byId.set(model.id,{...byId.get(model.id),...model});}
 const out={schema:MODEL_CATALOG_SCHEMA,updatedAt:value?.updatedAt||null,defaults:{...base.defaults,...Object.fromEntries(Object.entries(value?.defaults||{}).filter(([k,v])=>KINDS.includes(k)&&typeof v==='string'))},models:[...byId.values()].sort((a,b)=>a.id.localeCompare(b.id))};
 for(const kind of KINDS){const selected=out.defaults[kind];if(selected&&!out.models.some(m=>m.id===selected))out.models.push(entry(selected,kind));}
 return out;
}
export function loadCatalog(dir,defaults){
 const file=join(dir,'model-catalog.json');let parsed;
 try{if(existsSync(file))parsed=JSON.parse(readFileSync(file,'utf8'));}catch{parsed=null;}
 return normalizeCatalog(parsed,defaults);
}
export function saveCatalog(dir,catalog){
 const file=join(dir,'model-catalog.json'),tmp=file+'.tmp';
 writeFileSync(tmp,JSON.stringify(catalog,null,2)+'\n',{mode:0o600});chmodSync(tmp,0o600);renameSync(tmp,file);return catalog;
}
export function mergeModels(catalog,models){
 const next=normalizeCatalog({...catalog,updatedAt:new Date().toISOString(),models:[...catalog.models,...models]},catalog.defaults);
 // A sync observes the gateway. Existing manual disables remain disabled.
 const observed=new Set(models.map(m=>m.id));
 next.models=next.models.map(m=>observed.has(m.id)?m:{...m,available:false});
 for(const m of models){const current=catalog.models.find(x=>x.id===m.id);if(current?.enabled===false){const row=next.models.find(x=>x.id===m.id);if(row)row.enabled=false;}}
 return next;
}
export function catalogView(catalog,{admin=false}={}){
 const models=catalog.models.map(m=>({id:m.id,kind:m.kind,enabled:m.enabled!==false,available:m.available!==false,capability:m.capability,capabilities:modelCapabilities(m.id,m.kind),source:m.source,...(admin?{object:m.object||'',ownedBy:m.ownedBy||''}: {})}));
 return {schema:catalog.schema,updatedAt:catalog.updatedAt,defaults:catalog.defaults,models};
}
export function ensureSelectable(catalog,kind,model){
 const found=catalog.models.find(m=>m.id===model&&m.kind===kind);
 if(!found||found.enabled===false||found.available===false)throw Error('模型未在 Studio 中启用或当前网关不可用');
 if((kind==='image'||kind==='video')&&!found.capability)throw Error('该模型尚未配置 Studio 的能力参数');
 return found;
}
export function knownCapabilities(){return Object.keys(MODEL_CAPABILITIES);}
