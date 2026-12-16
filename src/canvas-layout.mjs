export const W=232,H=200;
export const generated=n=>n?.type==='image'||n?.type==='video';
export const nodeHeight=n=>n.frameHeight??(n.type==='asset'?320:n.type==='video'?278:n.type==='audio'?302:n.type==='image'?222:n.type==='output'?242:H);
export const nodeWidth=n=>n.frameWidth??W;

export function bounds(nodes){
 if(!nodes.length)return {x:0,y:0,w:W,h:H};
 const x=Math.min(...nodes.map(n=>n.x)),y=Math.min(...nodes.map(n=>n.y));
 return {x,y,w:Math.max(...nodes.map(n=>n.x+nodeWidth(n)))-x,h:Math.max(...nodes.map(n=>n.y+nodeHeight(n)))-y};
}

function frameSize(node){
 const [w,h]=String(node?.ratio||node?.size||'').split(/[:x]/).map(Number);
 const aspect=w>0&&h>0?w/h:node?.type==='video'?16/9:1;
 if(aspect<.85)return {frameWidth:244,frameHeight:410};
 if(aspect>1.25)return {frameWidth:304,frameHeight:264};
 return {frameWidth:276,frameHeight:334};
}

// These frames are a projection of the graph, never inputs to the paid run or undo stack.
export function canvasScene(doc){
 const byId=new Map(doc.nodes.map(n=>[n.id,n]));
 const hidden=new Set(doc.nodes.filter(n=>n.type==='group'&&n.fields?.collapsed==='true')
  .flatMap(n=>String(n.fields.members||'').split(',')).filter(id=>byId.get(id)?.type!=='group'));
 const outputs=new Map(),connected=new Set();
 for(const {from,to} of doc.edges){
  if(!generated(byId.get(from))||byId.get(to)?.type!=='output'||hidden.has(to))continue;
  connected.add(from);
  if(!outputs.has(to))outputs.set(to,[]);
  outputs.get(to).push(from);
 }
 const nodes=doc.nodes.filter(n=>!hidden.has(n.id)).map(n=>{
  const inputs=outputs.get(n.id);
  if(!inputs)return n;
  const size=frameSize(byId.get(inputs[0]));
  // Respect the available gap in hand-positioned templates.
  for(const b of doc.nodes){
   if(b===n||hidden.has(b.id))continue;
   if(b.x>n.x&&b.y<n.y+size.frameHeight&&b.y+nodeHeight(b)>n.y)size.frameWidth=Math.min(size.frameWidth,Math.max(W,b.x-n.x-20));
   if(b.y>n.y&&b.x<n.x+size.frameWidth&&b.x+W>n.x)size.frameHeight=Math.min(size.frameHeight,Math.max(190,b.y-n.y-20));
  }
  return {...n,...size,inputs};
 });
 const edges=[...doc.edges];
 for(const source of nodes.filter(generated)){
  if(connected.has(source.id))continue;
  const frame={id:'$result:'+source.id,type:'output',inputs:[source.id],virtual:true,...frameSize(source),x:source.x+W+72,y:source.y};
  // Skip occupied columns, including downstream videos and earlier result frames.
  const row=nodes.filter(n=>n.y<frame.y+frame.frameHeight+20&&n.y+nodeHeight(n)+20>frame.y).sort((a,b)=>a.x-b.x);
  for(const n of row){
   if(n.x>=frame.x+frame.frameWidth+22)break;
   if(n.x+nodeWidth(n)+22>frame.x)frame.x=n.x+nodeWidth(n)+72;
  }
  nodes.push(frame);edges.push({from:source.id,to:frame.id,virtual:true});
 }
 return {nodes,edges,hidden,byId:new Map(nodes.map(n=>[n.id,n]))};
}

export function frameScope(scene,ids){
 if(!ids.length)return scene.nodes;
 const scope=new Set(ids);
 return scene.nodes.filter(n=>scope.has(n.id)||n.inputs?.some(id=>scope.has(id)));
}
