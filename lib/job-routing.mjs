import {createHash} from 'node:crypto';
import {modelCapabilities} from './model-capabilities.mjs';

export function endpointFingerprint(value){
 if(!value)return null;
 const url=new URL(value);
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('模型渠道地址无效');
 return createHash('sha256').update(url.href.replace(/\/+$/,'')).digest('hex');
}

export function jobRouting(env,muse){
 const imageProvider=env.MUSE_IMAGE_PROVIDER||'tuzi';
 if(!['tuzi','muse2'].includes(imageProvider))throw Error('MUSE_IMAGE_PROVIDER 必须是 tuzi 或 muse2');
 const gateway=env.MUSE_NEW_API_BASE_URL?.replace(/\/+$/,'');
 const alternate=(env.MUSE_2_BASE_URL||env.MUSE2_BASE_URL)?.replace(/\/+$/,'').replace(/\/v1$/,'');
 const pairs={
  tuzi:{base:gateway,key:env.MUSE_NEW_API_KEY},
  muse2:{base:alternate,key:env.MUSE_2_API_KEY||env.MUSE2_API_KEY},
  muse:{base:muse.configured?env.MUSE2_BASE_URL?.replace(/\/+$/,'').replace(/\/v1$/,''):null,key:muse.configured?env.MUSE2_API_KEY:null}
 };
 const dedicatedModels=new Set((env.MUSE_IMAGE_TUZI_MODELS||'').split(',').map(s=>s.trim()).filter(Boolean));
 const base=env.MUSE_IMAGE_TUZI_BASE_URL?.trim().replace(/\/+$/,'');
 const key=env.MUSE_IMAGE_TUZI_API_KEY?.trim();
 if(base||key||dedicatedModels.size){
  if(!base||!key||!dedicatedModels.size||imageProvider!=='tuzi'||!gateway||!pairs.tuzi.key)throw Error('图片专用 tuzi-api 需要完整的主网关、专用地址、令牌和模型清单');
  for(const model of dedicatedModels)if(!modelCapabilities(model,'image'))throw Error('MUSE_IMAGE_TUZI_MODELS 包含不支持的图片模型');
  if(endpointFingerprint(base)===endpointFingerprint(gateway))throw Error('图片专用 tuzi-api 地址不能与主网关相同');
  pairs.imageTuzi={base,key};
 }
 for(const route of Object.values(pairs))Object.assign(route,{fingerprint:endpointFingerprint(route.base)});
 const legacy=endpointFingerprint(env.MUSE_LEGACY_TUZI_BASE_URL);
 function provider(kind,explicit){
  return explicit==='muse'||explicit==='local'?explicit:kind==='image'?imageProvider:'tuzi';
 }
 // Choose the tuzi-api instance once, before charging. Only that instance
 // owns channel failover and any async task IDs issued by this submission.
 function destination(name,kind,model){
  return name==='tuzi'&&kind==='image'&&dedicatedModels.has(model)?pairs.imageTuzi:pairs[name];
 }
 function resolve(job){
  if(job.provider==='imageTuzi')return null;
  if(job.provider==='tuzi'&&job.kind==='image'&&pairs.imageTuzi&&job.provider_endpoint===pairs.imageTuzi.fingerprint)return pairs.imageTuzi;
  const route=pairs[job.provider];
  if(!route?.fingerprint||!route.key||job.provider==='muse2'&&job.kind!=='image')return null;
  if(job.provider_endpoint===route.fingerprint||
    job.provider==='tuzi'&&job.provider_endpoint==='legacy'&&legacy===route.fingerprint)return route;
  return null;
 }
 return {imageProvider,pairs,provider,resolve,destination,dedicatedModels};
}
