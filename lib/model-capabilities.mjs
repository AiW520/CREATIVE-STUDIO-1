// Model-specific contracts, verified 2026-12-07. Sources and compatibility notes:
// deploy/MODEL_CAPABILITIES.md. Never infer one model's options from another.
export const MODEL_CAPABILITIES = {
 'gpt-image-1': {
  kind:'image', sizes:[
   {value:'auto',label:'自动',detail:'由模型选择'},
   {value:'1024x1024',label:'1:1',detail:'1024 × 1024',shape:'1'},
   {value:'1024x1536',label:'2:3',detail:'1024 × 1536',shape:'2/3'},
   {value:'1536x1024',label:'3:2',detail:'1536 × 1024',shape:'3/2'}
  ], defaultSize:'auto'
 },
 // Studio exposes a conservative subset of the GPT Image 2 sizes.
 'gpt-image-2': {
  kind:'image', sizes:[
   {value:'auto',label:'自动',detail:'由模型选择，实际尺寸以成图为准'},
   {value:'1024x1024',label:'1:1',detail:'请求 1024 × 1024',shape:'1'},
   {value:'1024x1536',label:'2:3',detail:'请求 1024 × 1536',shape:'2/3'},
   {value:'1536x1024',label:'3:2',detail:'请求 1536 × 1024',shape:'3/2'}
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
