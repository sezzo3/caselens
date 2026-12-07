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
 await Promise.all([view.confirm(), view.confirm()]);
 assert.deepEqual(calls.find(c=>c.method==='tools/call').params,{server:'echo',name:hostile,arguments:{query:hostile}});
 assert.equal(calls.filter(c=>c.method==='tools/call').length,1);
 assert.equal(view.takeContext(),undefined);
 host.querySelector('[data-role="include"]').checked=true;
 assert.equal(view.takeContext(),JSON.stringify({content:hostile}));
 assert.equal(view.takeContext(),undefined);
});
test('MCP confirmation has editable canonical JSON and invalid edits never dispatch', async()=>{
 const {host,view,calls}=setup(); await view.refresh();
 host.querySelector('[data-role="args"]').value=JSON.stringify({original:true});
 host.querySelector('[data-action="run"]').click();
 const editor=host.querySelector('[data-role="confirmation-args"]');
 assert.ok(editor); assert.equal(editor.hidden,false);
 assert.equal(editor.value,JSON.stringify({original:true},null,2));
 const priorOutput=host.querySelector('[data-role="output"]');
 priorOutput.textContent='Previous tool output';
 for(const invalid of ['{bad','[]','null','42','"x"','']) {
  editor.value=invalid; host.querySelector('[data-action="confirm"]').click();
  assert.match(host.querySelector('[data-role="confirmation-feedback"]').textContent,/valid JSON object/);
  assert.equal(editor.getAttribute('aria-invalid'),'true');
  assert.equal(priorOutput.textContent,'Previous tool output');
  assert.equal(calls.filter(c=>c.method==='tools/call').length,0);
  assert.equal(host.querySelector('[role="dialog"]').hidden,false);
 }
 editor.value=JSON.stringify({query:hostile}); await view.confirm();
 assert.equal(editor.hasAttribute('aria-invalid'),false);
 assert.equal(host.querySelector('[data-role="confirmation-feedback"]').textContent,'');
 assert.deepEqual(calls.at(-1).params.arguments,{query:hostile});
 assert.equal(host.querySelector('img'),null);
});
test('SSH Close during opening waits for real ID and server close, never publishes late up', async()=>{
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section');
 let resolveOpen, resolveClose; const calls=[], published=[];
 const transport={request(method,params) { calls.push({method,params});
  if(method==='tunnel/open') return new Promise(r=>resolveOpen=r);
  if(method==='tunnel/close') return new Promise(r=>resolveClose=r);
 },onTunnel:t=>published.push(t)};
 const view=createBridgeView(host,transport,{ssh:{host:'example.test',auth:'agent'}});
 view.openTunnel(); const opening=view.confirm();
 host.querySelector('[data-action="close-tunnel"]').click();
 assert.equal(calls.filter(c=>c.method==='tunnel/close').length,0);
 assert.match(host.querySelector('[data-role="tunnel"]').textContent,/cancelling/);
 resolveOpen({id:'real-id',status:'up',port:1234}); await Promise.resolve(); await Promise.resolve();
 assert.deepEqual(calls.at(-1),{method:'tunnel/close',params:{id:'real-id'}});
 assert.match(host.querySelector('[data-role="tunnel"]').textContent,/cancelling/);
 resolveClose({status:'down'}); await opening;
 assert.match(host.querySelector('[data-role="tunnel"]').textContent,/: down/);
 assert.deepEqual(published,[]);
});

test('SSH cancellation close failure stays error with real ID available for retry; second opens blocked', async()=>{
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section');
 let resolveOpen; const calls=[]; let failClose=true;
 const transport={request(method,params) { calls.push({method,params});
  if(method==='tunnel/open') return new Promise(r=>resolveOpen=r);
  if(method==='tunnel/close') return failClose ? Promise.reject(new Error('close failed')) : Promise.resolve({status:'down'});
 }};
 const view=createBridgeView(host,transport,{ssh:{host:'example.test'}});
 view.openTunnel(); const opening=view.confirm(); view.openTunnel(); assert.match(host.querySelector('[data-role="bridge-feedback"]').textContent,/Close the existing/);
 host.querySelector('[data-action="close-tunnel"]').click();
 resolveOpen({id:'retry-id',status:'up'}); await assert.rejects(opening,/close failed/);
 assert.match(host.querySelector('[data-role="tunnel"]').textContent,/: error/);
 view.openTunnel(); assert.match(host.querySelector('[data-role="bridge-feedback"]').textContent,/Close the existing/);
 failClose=false; host.querySelector('[data-action="close-tunnel"]').click(); await Promise.resolve();
 assert.deepEqual(calls.at(-1),{method:'tunnel/close',params:{id:'retry-id'}});
 assert.match(host.querySelector('[data-role="tunnel"]').textContent,/: down/);
});

test('SSH action gate, TOFU confirm and reject travel over transport; configured host and fingerprint remain text',async()=>{
 for(const accepted of [true,false]) {
 const {host,view,calls}=setup(); view.openTunnel(); assert.equal(calls.length,0);
 await view.confirm(); assert.ok(host.querySelector('[role="dialog"]').textContent.includes('SHA256:abc'));
 if(accepted) { await view.confirm(); assert.equal(calls.at(-1).params.confirmFingerprint,'SHA256:abc'); }
 else { await view.reject(); assert.ok(!calls.some(c=>c.method==='tunnel/close')); assert.ok(!calls.some(c=>c.params?.confirmFingerprint)); }
 assert.ok(host.textContent.includes('example.test'));
 }
});

test('unconfigured SSH click gives guidance without requests or a confirmation', () => {
 const {document} = parseHTML('<section></section>');
 const host = document.querySelector('section');
 const calls = [];
 createBridgeView(host, {request: (...args) => calls.push(args)});
 assert.doesNotThrow(() => host.querySelector('[data-action="open-tunnel"]').click());
 assert.match(host.querySelector('[data-role="bridge-feedback"]').textContent, /Provider options.*Other providers do not need SSH/);
 assert.equal(host.querySelector('[data-role="confirmation"]').hidden, true);
 assert.deepEqual(calls, []);
});

test('the review button handles invalid JSON without changing tool output or making requests', async () => {
 const {host,view,calls} = setup();
 await view.refresh();
 host.querySelector('[data-role="args"]').value = '{invalid';
 host.querySelector('[data-role="output"]').textContent = 'Previous tool result';
 assert.doesNotThrow(() => host.querySelector('[data-action="run"]').click());
 assert.match(host.querySelector('[data-role="bridge-feedback"]').textContent, /valid JSON object/);
 assert.equal(host.querySelector('[data-role="output"]').textContent, 'Previous tool result');
 assert.equal(host.querySelector('[data-role="confirmation"]').hidden, true);
 assert.deepEqual(calls.map(call => call.method), ['tools/list']);
});

test('whitespace-only SSH hosts are treated as unconfigured without opening or requesting anything', () => {
 const {document} = parseHTML('<section></section>');
 const host = document.querySelector('section'), calls = [];
 createBridgeView(host, {request: (...args) => calls.push(args)}, {ssh:{host:'  \t  '}});
 host.querySelector('[data-action="open-tunnel"]').click();
 assert.match(host.querySelector('[data-role="bridge-feedback"]').textContent, /Provider options/);
 assert.match(host.querySelector('[data-role="tunnel"]').textContent, /not configured/);
 assert.equal(host.querySelector('[data-role="confirmation"]').hidden, true);
 assert.deepEqual(calls, []);
});
