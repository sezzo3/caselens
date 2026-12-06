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
 assert.equal(prepared.required,true); assert.equal(Object.hasOwn(prepared,'settings'),false);
 assert.throws(()=>gate.consume(prepared.id,{allowed:false},settings,tab),/denied/i);
 assert.throws(()=>gate.consume(prepared.id,{allowed:true},settings,tab),/expired/i);
 let p=gate.prepare({text:'evidence'},settings,tab); assert.throws(()=>gate.consume(p.id,{allowed:true},settings,{...tab,url:'https://other.test'}),/changed/i);
 p=gate.prepare({text:'evidence'},settings,tab); now=120001; assert.throws(()=>gate.consume(p.id,{allowed:true},settings,tab),/expired/i);
 p=gate.prepare({text:'evidence'},settings,tab); const allowed=gate.consume(p.id,{allowed:true,remember:true},settings,tab); assert.equal(allowed.extraction.text,'evidence');
 assert.equal(gate.prepare({text:'x'.repeat(5000)},settings,tab).required,false);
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
test('tool allowlist persists exact tuple only on explicit approval, subsequent calls bypass; revocation gates',async()=>{
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section'); const calls=[]; let saved;
 const settings={allowedTools:[],saveAllowedTools:async(v)=>{saved=structuredClone(v);}};
 const view=createBridgeView(host,{request:async(method,params)=>{calls.push({method,params});return method==='tools/list'?{tools:[{server:'s',name:'echo'}]}:{content:'ok'};}},settings);
 await view.refresh(); host.querySelector('[data-action="run"]').click();
 host.querySelector('[data-role="allow-always"]').checked=true; await view.confirm(); assert.deepEqual(saved,[['s','echo']]);
 host.querySelector('[data-action="run"]').click(); await new Promise(r=>setTimeout(r,0)); assert.equal(calls.filter(c=>c.method==='tools/call').length,2);
 settings.allowedTools=[]; host.querySelector('[data-action="run"]').click(); assert.equal(calls.filter(c=>c.method==='tools/call').length,2);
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

test('capture persists evidence locally only, and Clear case wipes captured results too',async()=>{
 const {CaptureSession,createCaptureState}=await import('../src/capture/session.js');
 let data={'caselens.cases':{one:{text:'case'}},caselensCapture:{result:{text:'secret'}}};
 const local={get:async()=>structuredClone(data),set:async v=>Object.assign(data,v)};
 const capture=new CaptureSession({storage:{local}},{}); await capture.update(createCaptureState());
 assert.ok(data.caselensCapture); await store.clearCase('one',local); assert.equal(data.caselensCapture,null);
});

