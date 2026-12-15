import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {defaultCatalog,loadCatalog,mergeModels,saveCatalog,ensureSelectable,catalogView} from '../lib/model-catalog.mjs';

test('model catalog keeps configured defaults and classifies gateway models',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'muse-models-'));
 try{
  let catalog=defaultCatalog({agentModel:'gpt-4o-mini',imageModel:'gpt-image-2',videoModel:'MiniMax-H3'});
  catalog=mergeModels(catalog,[{id:'gpt-4o-mini'},{id:'gpt-image-2'},{id:'MiniMax-H3'},{id:'new-chat-model'}]);
  assert.equal(catalog.models.find(m=>m.id==='gpt-image-2').kind,'image');
  assert.equal(catalog.models.find(m=>m.id==='MiniMax-H3').kind,'video');
  assert.equal(catalog.models.find(m=>m.id==='new-chat-model').kind,'agent');
  saveCatalog(dir,catalog);const loaded=loadCatalog(dir,catalog.defaults);
  assert.equal(loaded.defaults.image,'gpt-image-2');
  assert.equal(catalogView(loaded).models.find(m=>m.id==='gpt-image-2').capabilities.sizes.length>3,true);
  ensureSelectable(loaded,'image','gpt-image-2');
  assert.throws(()=>ensureSelectable(loaded,'image','new-chat-model'),/未在 Studio 中启用/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('manual disable survives a gateway sync and unavailable models cannot be selected',()=>{
 let catalog=defaultCatalog({agentModel:'gpt-4o-mini'});
 catalog=mergeModels(catalog,[{id:'gpt-4o-mini'}]);
 catalog.models.find(m=>m.id==='gpt-4o-mini').enabled=false;
 catalog=mergeModels(catalog,[{id:'gpt-4o-mini'}]);
 assert.equal(catalog.models.find(m=>m.id==='gpt-4o-mini').enabled,false);
 assert.throws(()=>ensureSelectable(catalog,'agent','gpt-4o-mini'),/未在 Studio 中启用/);
});
