import {createHash} from 'node:crypto';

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
 for(const route of Object.values(pairs))Object.assign(route,{fingerprint:endpointFingerprint(route.base)});
 const legacy=endpointFingerprint(env.MUSE_LEGACY_TUZI_BASE_URL);
 function provider(kind,explicit){
  return explicit==='muse'||explicit==='local'?explicit:kind==='image'?imageProvider:'tuzi';
 }
 function resolve(job){
  const route=pairs[job.provider];
  if(!route?.fingerprint||!route.key||job.provider==='muse2'&&job.kind!=='image')return null;
  if(job.provider_endpoint===route.fingerprint||
    job.provider==='tuzi'&&job.provider_endpoint==='legacy'&&legacy===route.fingerprint)return route;
  return null;
 }
 return {imageProvider,pairs,provider,resolve};
}
