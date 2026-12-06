import test from 'node:test';
import assert from 'node:assert/strict';

test('SW rejects foreign/content senders, bare analysis, denial and replay; preflight performs no network',async()=>{
 const listeners=[]; const settings={provider:'openai',model:'gpt-4o-mini',apiKey:'fake'}; let calls=0;
 const tab={id:7,url:'https://example.test'}; const extraction={text:'Scraped evidence',url:tab.url,blocks:[],tables:[],recordSets:[]};
 const oldChrome=globalThis.chrome, oldFetch=globalThis.fetch;
 globalThis.chrome={runtime:{id:'extension',getURL:p=>'chrome-extension://extension/'+p,onInstalled:{addListener(){}},onMessage:{addListener:f=>listeners.push(f)},sendMessage:async()=>{}},
 storage:{local:{get:async()=>structuredClone(settings)}},tabs:{query:async()=>[tab]},
 scripting:{executeScript:async opts=>[{result:opts.files?extraction:null}]}};
 globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({choices:[{message:{content:'invalid output'}}]}));};
 try {
 await import('../src/sw.js?security'); const handle=listeners[0];
 const sender={id:'extension',url:chrome.runtime.getURL('panel/index.html')};
 const request=message=>new Promise(resolve=>{const waiting=handle(message,sender,resolve);if(!waiting)resolve(undefined);});
 assert.equal(handle({type:'ANALYSE_ACTIVE_TAB'},{...sender,tab},()=>{}),false);
 assert.equal(handle({type:'ANALYSE_ACTIVE_TAB'},{...sender,id:'foreign'},()=>{}),false);
 for(const message of [{type:'BRIDGE_CONNECT'},{type:'BRIDGE_RPC',method:'tools/call'},{type:'BRIDGE_RPC',method:'tunnel/open'}]) {
  for(const invalidSender of [{...sender,id:'foreign'},{...sender,tab},{...sender,url:chrome.runtime.getURL('src/options.html')},{...sender,url:'https://evil.test'}, {id:'extension'}]) {
   assert.equal(handle({...message,origin:sender.url},invalidSender,()=>assert.fail('Unauthorized callback')),false);
  }
 }
 assert.equal((await request({type:'ANALYSE_ACTIVE_TAB'})).ok,false); assert.equal(calls,0);
 extraction.text=''; const empty=await request({type:'PREPARE_ANALYSIS'}); assert.equal(empty.ok,false); assert.match(empty.error,/No readable text/); assert.equal(calls,0); extraction.text='Scraped evidence';
 delete settings.apiKey; const missing=await request({type:'PREPARE_ANALYSIS'}); assert.equal(missing.ok,false); assert.match(missing.error,/Set your LLM key in options/); assert.equal(calls,0); settings.apiKey='fake';
 const p=await request({type:'PREPARE_ANALYSIS'}); assert.equal(p.ok,true); assert.equal(p.result.required,true); assert.equal(calls,0);
 assert.equal((await request({type:'ANALYSE_ACTIVE_TAB',id:p.result.id,allowed:false})).ok,false); assert.equal(calls,0);
 assert.equal((await request({type:'ANALYSE_ACTIVE_TAB',id:p.result.id,allowed:true})).ok,false);
 const next=await request({type:'PREPARE_ANALYSIS'}); const failed=await request({type:'ANALYSE_ACTIVE_TAB',id:next.result.id,allowed:true});
 assert.equal(calls,2); assert.equal(failed.rawOutput,'invalid output'); assert.equal(failed.extraction.text,extraction.text);
 } finally {globalThis.chrome=oldChrome;globalThis.fetch=oldFetch;}
});
