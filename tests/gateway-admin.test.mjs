import assert from 'node:assert/strict';
import {test} from 'node:test';
import {gatewayAdminUrl} from '../lib/gateway-admin.mjs';

test('gateway administration link is optional and accepts browser-facing HTTP URLs',()=>{
 for(const value of [undefined,'','  '])assert.equal(gatewayAdminUrl(value),'');
 assert.equal(gatewayAdminUrl(' http://192.168.1.150:3210/console/channel '),'http://192.168.1.150:3210/console/channel');
 assert.equal(gatewayAdminUrl('https://gateway.example.com'),'https://gateway.example.com/');
});

test('gateway administration link rejects executable URLs and credentials',()=>{
 for(const value of ['javascript:alert(1)','data:text/html,test','/console/channel','not-a-url','file:///etc/passwd','https://admin:password@example.com','https://example.com?key=secret','https://example.com/#token']){
  assert.throws(()=>gatewayAdminUrl(value),/MUSE_GATEWAY_ADMIN_URL/);
 }
});
