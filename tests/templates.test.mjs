import assert from 'node:assert/strict';
import {test} from 'node:test';
import {graphIndex,planGraph,validateGraph} from '../lib/studio-graph.mjs';
import {templateAvailability,templates,skillDocument,editSkillShot} from '../lib/templates.mjs';

const ready={enabled:true,online:true,models:[{id:'muse-image'},{id:'muse-video'}]};

test('all 14 built-in workflows validate and include a description',()=>{
 assert.equal(templates.length,14);
 assert.equal(new Set(templates.map(t=>t.name)).size,14);
 for(const t of templates){
  const {document}=t;
  assert(t.category&&t.summary,t.name);
  const graph=validateGraph(document);
  const plan=planGraph(graph);
  assert(plan.length>0,t.name);
  assert(plan.every(n=>n.prompt.trim()),t.name);
  assert(plan.every(n=>n.node.provider==='muse'&&t.requires.includes(n.node.model)),t.name);
  assert(graph.nodes.every(n=>!n.assetId),t.name);
 }
});

test('Siddhartha connects six structured shots through reusable actors to reviewed export',()=>{
 const example=templates.find(t=>t.name==='悉达多：觉醒之路');
 const graph=validateGraph(example.document);
 const {byId,parents,children}=graphIndex(graph);
 const shots=graph.nodes.filter(n=>n.type==='shot');
 assert.equal(shots.length,6);
 assert.equal(graph.nodes.filter(n=>n.type==='character').length,3);
 assert.equal(graph.nodes.filter(n=>n.type==='scene').length,3);
 for(const shot of shots){
  assert(shot.fields.stillPrompt&&shot.fields.videoPrompt);
  assert.notEqual(shot.fields.stillPrompt,shot.fields.videoPrompt);
  const types=parents.get(shot.id).map(id=>byId.get(id).type);
  assert(types.includes('scene')&&types.includes('character')&&types.includes('script'));
  const [image,video]=children.get(shot.id).map(id=>byId.get(id));
  assert.equal(image.type,'image');
  assert.equal(video.type,'video');
  assert(children.get(image.id).includes(video.id));
  const [review]=children.get(video.id).map(id=>byId.get(id));
  assert.equal(review.type,'review');
  assert.equal(review.locked,undefined);
  assert(children.get(review.id).includes('timeline'));
 }
 assert.deepEqual(children.get('timeline'),['export']);
 const plan=planGraph(graph);
 assert.equal(plan.filter(n=>n.deps.length===1).length,6);
});

test('template expectations are gated on discovered capabilities',()=>{
 const normal=templates.find(t=>t.name==='图生视频镜头制作');
 const frames=templates.find(t=>t.requiresFrames);
 assert.equal(templateAvailability(normal,ready),'');
 assert.match(templateAvailability(normal,{...ready,online:false}),/未就绪/);
 assert.match(templateAvailability(normal,{...ready,models:[]}),/缺少 muse-video/);
 assert.match(templateAvailability(frames,ready),/未确认支持首尾帧/);
});

test('skills use configured defaults, preserve the source, and fall back by media type',()=>{
 const config={configured:true,imageModel:'gpt-image-2',videoModel:'MiniMax-H3',capabilities:{
  image:{sizes:[{value:'1024x1536'},{value:'auto'}]},video:{ratios:['16:9','9:16']},
 }};
 assert.equal(new Set(templates.map(t=>t.category)).size,5);
 for(const template of templates){
  const before=structuredClone(template);
  const doc=skillDocument(template,config);
  const plan=planGraph(validateGraph(doc,config.capabilities.image));
  assert(plan.every(n=>!n.node.provider&&!n.node.model&&n.prompt.trim()),template.name);
  assert.equal(templateAvailability(template,null,config)!=='',!!template.requiresFrames);
  if(template.name==='竖屏短视频广告'){
   const videos=plan.filter(n=>n.node.type==='video');
   assert.equal(videos.length,3);
   assert(videos.every(n=>n.node.ratio==='9:16'&&n.deps.length===1));
  }
  if(template.name==='电影海报设计')assert.equal(plan[0].node.size,'1024x1536');
  if(template.name==='商品海报与电商主图'){
   doc.nodes.find(n=>n.type==='prop').assetId='product-image';
   assert(planGraph(doc).every(n=>n.assetIds.includes('product-image')));
  }
  const partial=skillDocument(template,{...config,configured:false});
  assert(partial.nodes.filter(n=>n.type==='image').every(n=>n.model==='muse-image'));
  assert(partial.nodes.filter(n=>n.type==='video').every(n=>!n.model));
  doc.nodes[0].text='edited';
  doc.edges.pop();
  assert.deepEqual(template,before);
 }
});

test('editing one shot replaces the example in both prompts without changing other shots',()=>{
 const original=templates.find(t=>t.name==='产品广告短片').document;
 const before=planGraph(validateGraph(original));
 const shot=original.nodes.find(n=>n.type==='shot');
 const doc=structuredClone(original);
 doc.nodes=doc.nodes.map(n=>n.id===shot.id?editSkillShot(n,'书页','风翻过纸页。'):n);
 const after=planGraph(validateGraph(doc));
 for(const item of after){
  if(item.id.endsWith('-01')){
   assert.match(item.prompt,/书页/);
   assert.match(item.prompt,/风翻过纸页/);
   assert(!item.prompt.includes(shot.text));
   assert(!item.prompt.includes(shot.title));
  }else assert.equal(item.fingerprint,before.find(n=>n.id===item.id).fingerprint);
 }
 assert.equal(shot.fields.action,shot.text);
});
