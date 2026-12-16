import test from 'node:test';
import assert from 'node:assert/strict';
import {readDirectorStream} from '../lib/director-stream.mjs';
import {canvasScene,frameScope,nodeWidth,bounds} from '../src/canvas-layout.mjs';

const chunk=content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\r\n\r\n';
test('director previews only complete operations, handles split Chinese characters and does not expose tool payloads',async()=>{
 const operations=[
  {tool:'create_node',node:{id:'p',type:'prompt',text:'星空 “「月」” "} ]"',x:41,y:91,assetId:'private'}},
  {tool:'create_node',node:{id:'i',type:'image',title:'构图'}},
  {tool:'connect_nodes',from:'p',to:'i'},
  {tool:'update_node',id:'p',patch:{assetId:'private'}},
 ];
 const plan=JSON.stringify({operations,summary:'夜空',references:[{tool:'update_node',id:'other'}]});
 const bytes=Buffer.from(': heartbeat\n\n'+chunk(plan.slice(0,10))+chunk(plan.slice(10))+'data: [DONE]\n\n');
 const events=[];
 const result=await readDirectorStream(Array.from(bytes,b=>Buffer.from([b])),p=>events.push(p));
 assert.equal(result.choices[0].message.content,plan);
 assert.deepEqual(events.map(e=>e.operations.length),[0,1,2,3,4]);
 assert.equal(events[1].operations[0].text,operations[0].node.text);
 assert.ok(!JSON.stringify(events).includes('private'));
});
test('director never commits a stream cut short after valid-looking JSON or an error frame',async()=>{
 const json=chunk('{"operations":[],"summary":"ok"}');
 for(const suffix of ['','data: {"error":{"message":"interrupted"}}\n\n','data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n']){
  await assert.rejects(readDirectorStream([Buffer.from(json+suffix)],()=>{}));
 }
});
test('implicit frames fit with their source without changing old documents or overlapping downstream video',()=>{
 const doc={nodes:[{id:'i',type:'image',size:'864x1536',x:0,y:0},{id:'v',type:'video',x:310,y:0}],edges:[{from:'i',to:'v'}]};
 const before=structuredClone(doc),scene=canvasScene(doc);
 assert.deepEqual(doc,before);
 assert.equal(scene.edges.length,3);
 const [a,b]=scene.nodes.filter(n=>n.virtual);
 assert.ok(a.x>=310+nodeWidth(doc.nodes[1]));
 assert.ok(b.x>=a.x+nodeWidth(a));
 assert.ok(a.frameHeight>a.frameWidth&&b.frameHeight<b.frameWidth);
 const focused=frameScope(scene,['i']);
 assert.deepEqual(focused.map(n=>n.id),['i',a.id]);
 assert.equal(bounds(focused).w,a.x+nodeWidth(a));
});
test('existing output galleries are reused, including multiple inputs and collapsed groups',()=>{
 const doc={nodes:['image','video','output'].map((type,i)=>({id:String(i),type,x:310*i,y:0})),edges:[{from:'0',to:'2'},{from:'1',to:'2'}]};
 const scene=canvasScene(doc);
 assert.equal(scene.nodes.length,3);
 assert.deepEqual(scene.byId.get('2').inputs,['0','1']);
 assert.equal(frameScope(scene,['1'])[1].id,'2');
 doc.nodes.push({type:'group',id:'g',x:0,y:0,fields:{members:'0,2',collapsed:'true'}});
 const collapsed=canvasScene(doc);
 assert.equal(collapsed.nodes.filter(n=>n.virtual).length,1);
 assert.equal(collapsed.nodes.find(n=>n.virtual).inputs[0],'1');
});
