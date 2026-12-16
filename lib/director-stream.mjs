// Read-only previews. A partial response never becomes an executable tool call.
function previewOperation(op){
 const label=v=>typeof v==='string'?v.trim().slice(0,64):'';
 if(op?.tool==='create_node'&&label(op.node?.id)&&label(op.node?.type)){
  return {tool:op.tool,id:label(op.node.id),type:label(op.node.type),title:label(op.node.title),text:label(op.node.text),
   x:Number.isFinite(op.node.x)?op.node.x:null,y:Number.isFinite(op.node.y)?op.node.y:null};
 }
 if(op?.tool==='update_node'&&label(op.id))return {tool:op.tool,id:label(op.id)};
 if(op?.tool==='connect_nodes'&&label(op.from)&&label(op.to))return {tool:op.tool,from:label(op.from),to:label(op.to)};
}

// Keep the JSON cursor across UTF-8 and token boundaries, including escaped quotes.
function operationReader(emit){
 let depth=0,quoted=false,escaped=false,start=-1,level=0,cursor=0;
 const operations=[];
 return text=>{
  for(;cursor<text.length&&operations.length<80;cursor++){
   const ch=text[cursor];
   if(quoted){
    if(escaped)escaped=false;
    else if(ch==='\\')escaped=true;
    else if(ch==='"')quoted=false;
    continue;
   }
   if(ch==='"'){quoted=true;continue;}
   if(ch==='['){
    if(!level&&(depth===0||depth===1&&/"operations"\s*:\s*$/.test(text.slice(Math.max(0,cursor-96),cursor))))level=depth+1;
    depth++;
   }else if(ch==='{'){
    if(level&&depth===level)start=cursor;
    depth++;
   }else if(ch==='}'){
    depth--;
    if(level&&depth===level&&start>=0){
     let next;
     try{next=previewOperation(JSON.parse(text.slice(start,cursor+1)));}catch{}
     if(next){operations.push(next);emit({stage:'planning',operations:[...operations]});}
     start=-1;
    }
   }else if(ch===']'){
    if(depth===level)level=0;
    depth--;
   }
  }
 };
}

export async function readDirectorStream(body,emit){
 const decoder=new TextDecoder(),read=operationReader(emit);
 let pending='',text='',bytes=0,done=false,finished=false;
 function consume(line){
  if(!line.startsWith('data:'))return;
  const data=line.slice(5).trim();
  if(!data)return;
  if(data==='[DONE]'){done=true;return;}
  const event=JSON.parse(data);
  if(event.error)throw Error('导演回复中断，请核对任务');
  const choice=event.choices?.[0],delta=choice?.delta?.content;
  if(choice?.finish_reason&&choice.finish_reason!=='stop')throw Error('导演回复不完整，未应用草稿');
  if(choice?.finish_reason==='stop')finished=true;
  if(typeof delta==='string'&&delta){
   if(!text)emit({stage:'planning',operations:[]});
   text+=delta;
   if(text.length>24000)throw Error('导演回复过长，未应用草稿');
   read(text);
  }
 }
 for await(const chunk of body){
  bytes+=chunk.length;
  if(bytes>4*1024*1024)throw Error('导演响应超过限制');
  pending+=decoder.decode(chunk,{stream:true});
  const lines=pending.split('\n');pending=lines.pop();
  for(const line of lines){consume(line);if(done)break;}
  if(done)break;
 }
 if(!done)consume(pending+decoder.decode());
 if(!(done||finished)||!text.trim())throw Error('导演回复中断，未应用草稿');
 return {choices:[{message:{content:text}}]};
}
