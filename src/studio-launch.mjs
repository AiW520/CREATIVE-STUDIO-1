export function startingCanvas(mode,brief){
 if(mode==='story')return {
  nodes:[
   {id:'script',type:'script',title:'故事草稿',text:brief,x:50,y:70},
   {id:'shot-01',type:'shot',title:'场景建立',text:'',fields:{order:'1',duration:'5',shotSize:'全景'},x:365,y:70},
   {id:'shot-02',type:'shot',title:'动作推进',text:'',fields:{order:'2',duration:'5',shotSize:'中景'},x:365,y:380},
   {id:'shot-03',type:'shot',title:'情绪落点',text:'',fields:{order:'3',duration:'5',shotSize:'近景'},x:365,y:690}
  ],edges:[1,2,3].map(n=>({from:'script',to:'shot-0'+n}))
 };
 const kind=mode==='video'?'video':'image';
 return {nodes:[
  {id:'prompt',type:'prompt',title:'创意提示词',text:brief,x:50,y:85},
  {id:'generate',type:kind,title:kind==='video'?'生成镜头':'生成图片',x:365,y:85},
  {id:'output',type:'output',title:'作品预览',x:680,y:85}
 ],edges:[{from:'prompt',to:'generate'},{from:'generate',to:'output'}]};
}
