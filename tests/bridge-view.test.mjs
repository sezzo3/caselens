import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createBridgeView } from '../panel/bridge-view.js';
const hostile = '<img src=x onerror=alert(1)>';
function setup() {
 const {document} = parseHTML('<section id="bridge"></section>'); const calls=[];
 const transport = { async request(method, params) { calls.push({method,params});
 if(method==='tools/list') return {tools:[{server:'echo',name:hostile,description:hostile}]};
 if(method==='tools/call') return {content:hostile};
 if(method==='tunnel/open') return params.confirmFingerprint ? {id:'t1',status:'up',port:4567} : {status:'confirmation-required',fingerprint:'SHA256:abc',host:'example.test',port:22};
 return {status:'down'};
 }};
 const host=document.querySelector('#bridge'); const view=createBridgeView(host,transport,{ssh:{host:'example.test',port:22,user:'u',auth:'agent',remotePort:11434}});
 return {document,host,view,calls};
}
test('MCP confirmation displays exact frozen args, cancel never calls, confirm calls only once; results opt in', async()=>{
 const {host,view,calls}=setup(); await view.refresh();
 assert.equal(host.querySelector('img'),null); assert.ok(host.textContent.includes(hostile));
 host.querySelector('[data-role="args"]').value=JSON.stringify({query:hostile});
 host.querySelector('[data-action="run"]').click();
 assert.equal(calls.filter(c=>c.method==='tools/call').length,0);
 assert.ok(host.querySelector('[role="dialog"]').textContent.includes(JSON.stringify({query:hostile},null,2)));
 host.querySelector('[data-action="reject"]').click();
 assert.equal(calls.filter(c=>c.method==='tools/call').length,0);
 host.querySelector('[data-action="run"]').click();
 host.querySelector('[data-role="args"]').value='{}';
 await view.confirm(); await view.confirm();
 assert.deepEqual(calls.find(c=>c.method==='tools/call').params,{server:'echo',name:hostile,arguments:{query:hostile}});
 assert.equal(calls.filter(c=>c.method==='tools/call').length,1);
 assert.equal(view.takeContext(),undefined);
 host.querySelector('[data-role="include"]').checked=true;
 assert.equal(view.takeContext(),JSON.stringify({content:hostile}));
 assert.equal(view.takeContext(),undefined);
});
test('SSH action gate, TOFU confirm and reject travel over transport; configured host and fingerprint remain text',async()=>{
 for(const accepted of [true,false]) {
 const {host,view,calls}=setup(); view.openTunnel(); assert.equal(calls.length,0);
 await view.confirm(); assert.ok(host.querySelector('[role="dialog"]').textContent.includes('SHA256:abc'));
 if(accepted) { await view.confirm(); assert.equal(calls.at(-1).params.confirmFingerprint,'SHA256:abc'); }
 else { await view.reject(); assert.equal(calls.at(-1).method,'tunnel/close'); assert.ok(!calls.some(c=>c.params?.confirmFingerprint)); }
 assert.ok(host.textContent.includes('example.test'));
 }
});
