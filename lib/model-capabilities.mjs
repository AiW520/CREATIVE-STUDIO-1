// Model-specific contracts, updated 2026-12-13. Sources and compatibility notes:
// deploy/MODEL_CAPABILITIES.md. Never infer one model's options from another.
function requestSize(label,width,height){
 return {value:`${width}x${height}`,label,detail:`请求 ${width} × ${height}`,shape:label.replace(':','/')};
}

export const MODEL_CAPABILITIES = {
 'gpt-image-1': {
  kind:'image', sizes:[
   {value:'auto',label:'自动',detail:'由模型选择'},
   {value:'1024x1024',label:'1:1',detail:'1024 × 1024',shape:'1'},
   {value:'1024x1536',label:'2:3',detail:'1024 × 1536',shape:'2/3'},
   {value:'1536x1024',label:'3:2',detail:'1536 × 1024',shape:'3/2'}
  ], defaultSize:'auto'
 },
 // Send exact pixel pairs. Some relays interpret a 16:9 string as 3:2.
 'gpt-image-2': {
  kind:'image', sizes:[
   {value:'auto',label:'自动',detail:'由模型选择'},
   requestSize('1:1',1024,1024),
   requestSize('16:9',1536,864),requestSize('9:16',864,1536),
   requestSize('3:2',1536,1024),requestSize('2:3',1024,1536),
   requestSize('4:3',1280,960),requestSize('3:4',960,1280),
   requestSize('5:4',1280,1024),requestSize('4:5',1024,1280),
   requestSize('21:9',1792,768),requestSize('9:21',768,1792)
  ], defaultSize:'auto'
 },
 // MUSE uses size as a composition hint, with no pixel guarantee.
 'muse-image': {
  kind:'image', sizes:[
   {value:'auto',label:'自动',detail:'由模型选择'},
   {value:'1024x1024',label:'1:1',detail:'正方形构图',shape:'1'},
   {value:'1024x1536',label:'2:3',detail:'竖版构图',shape:'2/3'},
   {value:'1536x1024',label:'3:2',detail:'横版构图',shape:'3/2'}
  ], defaultSize:'auto'
 },
 'MiniMax-H3': {
  kind:'video', ratios:['16:9','9:16','1:1','4:3','3:4','21:9'],
  resolutions:['768P','2K'], durations:Array.from({length:12},(_,i)=>i+4),
  defaults:{ratio:'16:9',resolution:'768P',duration:5}
 }
};
export function modelCapabilities(model,kind){
 const cap=MODEL_CAPABILITIES[model];return cap?.kind===kind?cap:null;
}
