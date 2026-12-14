export function gatewayAdminUrl(value){
 if(!value?.trim())return '';
 let url;
 try{url=new URL(value.trim());}catch{throw Error('MUSE_GATEWAY_ADMIN_URL 必须是完整的 HTTP 或 HTTPS 地址');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('MUSE_GATEWAY_ADMIN_URL 不能包含凭据、查询参数或片段');
 return url.href;
}
