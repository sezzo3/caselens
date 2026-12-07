import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import * as providers from '../src/providers.js';
import * as store from '../src/store.js';
import * as options from '../src/options.js';
import { AnalysisGate } from '../src/confirmation-session.js';
import { createBridgeView } from '../panel/bridge-view.js';

test('network wrapper rejects off-origin, path changes and credentials before any fetch',async()=>{
 let calls=0; const fetchImpl=async(url,opts)=>{calls++;assert.equal(opts.redirect,'error');return new Response('{}');};
 const endpoint='https://api.openai.com/v1/chat/completions';
 for(const target of ['https://evil.test/v1/chat/completions','https://api.openai.com/v1/other','https://u:***@api.openai.com/v1/chat/completions']) await assert.rejects(providers.providerFetch(target,{},endpoint,fetchImpl));
 await providers.providerFetch(endpoint,{},endpoint,fetchImpl); assert.equal(calls,1);
});
test('single use analysis permits bind tab, settings, payload and expire; deny sends nothing',()=>{
 let now=0; const gate=new AnalysisGate(()=>now); const settings={provider:'openai',model:'gpt-4o-mini'}; const tab={id:1,url:'https://example.test'};
 const prepared=gate.prepare({text:'evidence'},settings,tab,'untrusted');
 assert.equal(prepared.host,'api.openai.com'); assert.equal(Object.hasOwn(prepared,'settings'),false);
 assert.throws(()=>gate.consume(prepared.id,{allowed:false},settings,tab),/denied/i);
 assert.throws(()=>gate.consume(prepared.id,{allowed:true},settings,tab),/expired/i);
 let p=gate.prepare({text:'evidence'},settings,tab); assert.throws(()=>gate.consume(p.id,{allowed:true},settings,{...tab,url:'https://other.test'}),/changed/i);
 p=gate.prepare({text:'evidence'},settings,tab); now=120001; assert.throws(()=>gate.consume(p.id,{allowed:true},settings,tab),/expired/i);
 p=gate.prepare({text:'evidence'},settings,tab); const allowed=gate.consume(p.id,{allowed:true,remember:true},settings,tab); assert.equal(allowed.extraction.text,'evidence');
 const next=gate.prepare({text:'x'.repeat(5000)},settings,tab);
 assert.throws(()=>gate.consume(next.id,{allowed:false},settings,tab),/denied/i);
});
test('analysis approval cannot follow the same tab into another window',()=>{
 const gate=new AnalysisGate(); const settings={provider:'openai'};
 const tab={id:1,windowId:2,url:'https://example.test'};
 const prepared=gate.prepare({text:'evidence'},settings,tab);
 assert.throws(()=>gate.consume(prepared.id,{allowed:true},settings,{...tab,windowId:3}),/changed/i);
});
test('profile lock UI explicitly discloses unencrypted local secrets; no approval persistence wiring remains',async()=>{
 const {readFile}=await import('node:fs/promises');
 const html=await readFile(new URL('../src/options.html',import.meta.url),'utf8');
 const {document}=parseHTML(html);
 const copy=document.querySelector('#new-passphrase').closest('fieldset').textContent;
 assert.match(copy,/UI.convenience/i); assert.match(copy,/not encryption/i);
 assert.match(copy,/API keys.*SSH settings.*chrome\.storage\.local/i);
 assert.equal(document.querySelector('#revoke-tools'),null);
 for(const path of ['../panel/panel.js','../panel/bridge-view.js','../src/options.js','../src/confirmation-session.js']) {
  const source=await readFile(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(source,/allowedTools|allow-always|AllowAlways|saveAllowedTools|setAllowedTools/);
  assert.doesNotMatch(source,/localStorage|storage\.sync/);
 }
});
test('clear case deletes all local case evidence but leaves provider settings',async()=>{
 let data={'caselens.cases':{one:{text:'secret'},two:{text:'other'}},apiKey:'keep'};
 const storage={get:async()=>structuredClone(data),set:async(v)=>Object.assign(data,v)};
 await store.clearCase('one',storage); assert.equal(data['caselens.cases'].one,undefined); assert.ok(data['caselens.cases'].two); assert.equal(data.apiKey,'keep');
});
test('optional lock hashes with random salt, constant-length compare, and persisted backoff',async()=>{
 const lock=await options.hashPassphrase('sample'); assert.notEqual(lock.hash,'sample'); assert.equal(lock.hash.length,64);
 assert.notEqual(lock.salt,(await options.hashPassphrase('sample')).salt);
 assert.equal(await options.checkPassphrase('sample',lock),true); assert.equal(await options.checkPassphrase('wrong',lock),false);
 let state={optionsLock:lock}; const storage={get:async()=>structuredClone(state),set:async(v)=>Object.assign(state,v)};
 assert.equal(await options.unlockOptions('wrong',storage,1000),false); assert.equal(state.optionsLock.lockedUntil,61000);
 assert.equal(await options.unlockOptions('sample',storage,2000),false); assert.equal(await options.unlockOptions('sample',storage,61001),true);
});
test('legacy stored approvals cannot bypass fresh confirmation for two identical tool calls',async()=>{
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section'); const calls=[];
 // Simulate old chrome.storage.local state and the old persistence callback.
 const settings={allowedTools:[['s','echo']],saveAllowedTools:async()=>assert.fail('Must never persist approvals')};
 const view=createBridgeView(host,{request:async(method,params)=>{calls.push({method,params});return method==='tools/list'?{tools:[{server:'s',name:'echo'}]}:{content:'ok'};}},settings);
 await view.refresh();
 for(let count=0;count<2;count++) {
  host.querySelector('[data-action="run"]').click(); await Promise.resolve();
  assert.equal(calls.filter(c=>c.method==='tools/call').length,count);
  assert.equal(host.querySelector('[role="dialog"]').hidden,false);
  assert.equal(host.querySelector('[data-role="allow-always"]'),null);
  assert.match(host.querySelector('[data-role="confirmation-data"]').textContent,/Server: s\nTool: echo/);
  await view.confirm();
  assert.equal(calls.filter(c=>c.method==='tools/call').length,count+1);
  assert.equal(host.querySelector('[role="dialog"]').hidden,true);
  await view.confirm(); assert.equal(calls.filter(c=>c.method==='tools/call').length,count+1);
 }
 assert.deepEqual(calls.filter(c=>c.method==='tools/call').map(c=>c.params),[
  {server:'s',name:'echo',arguments:{}},{server:'s',name:'echo',arguments:{}}
 ]);
});
test('bridge never prints pairing tokens even when legacy print flag is true', async()=>{
 const {mkdtemp,rm}=await import('node:fs/promises'); const {join}=await import('node:path');
 const {loadOrCreateToken,rotateTokenFile}=await import('../bridge/server.js');
 const dir=await mkdtemp(join(process.env.TMPDIR,'caselens-token-')); const logs=[]; const old=console.log; console.log=(...args)=>logs.push(args.join(' '));
 try {const path=join(dir,'.token'); const first=await loadOrCreateToken(path,{print:true}); const second=await rotateTokenFile(path,{print:true}); assert.ok(!logs.join('').includes(first));assert.ok(!logs.join('').includes(second));}
 finally {console.log=old;await rm(dir,{recursive:true,force:true});}
});
test('explicit extension CSP blocks remote scripts, objects and base rewrites',async()=>{
 const {readFile}=await import('node:fs/promises'); const manifest=JSON.parse(await readFile(new URL('../manifest.json',import.meta.url)));
 assert.equal(manifest.content_security_policy.extension_pages,"script-src 'self'; object-src 'self'; base-uri 'none'");
 assert.equal(manifest.externally_connectable,undefined);
});

test('saving a custom host requests its exact origin and switching away revokes old optional host',async()=>{
 const calls=[]; const permissions={request:async v=>{calls.push(['request',v]);return true;},remove:async v=>{calls.push(['remove',v]);return true;}};
 await options.updateProviderPermissions({provider:'custom',baseUrl:'https://new.test/v1'},{provider:'custom',baseUrl:'https://old.test/v1'},permissions);
 assert.deepEqual(calls,[['request',{origins:['https://new.test/*']}],['remove',{origins:['https://old.test/*']}] ]);
 calls.length=0; await options.updateProviderPermissions({provider:'openai'},{provider:'custom',baseUrl:'https://old.test/v1'},permissions);
 assert.deepEqual(calls,[['remove',{origins:['https://old.test/*']}] ]);
});

test('capture stores nothing new, and Clear case wipes legacy results too',async()=>{
 const {CaptureSession,createCaptureState}=await import('../src/capture/session.js');
 let data={'caselens.cases':{one:{text:'case'}},caselensCapture:{result:{text:'secret'}}};
 const local={get:async()=>structuredClone(data),set:async v=>Object.assign(data,v)};
 const capture=new CaptureSession({storage:{local}},{}); await capture.update(createCaptureState());
 assert.ok(data.caselensCapture); assert.deepEqual(data.caselensCapture,{result:{text:'secret'}}); await store.clearCase('one',local); assert.equal(data.caselensCapture,null);
});

