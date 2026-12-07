import test from 'node:test';
import assert from 'node:assert/strict';

test('SW rejects foreign/content senders, bare analysis, denial and replay; preflight performs no network',async()=>{
 const listeners=[]; const settings={provider:'openai',model:'gpt-4o-mini',apiKey:'fake'}; let calls=0;
 const tab={id:7,url:'https://example.test'};
 const {parseHTML}=await import('linkedom');
 const {extractPage}=await import('../src/extract.js');
 const {document}=parseHTML('<html><body><main><p>Scraped evidence</p></main></body></html>');
 const extraction=extractPage(document,{url:tab.url,Defuddle:null,Readability:null});
 const originalText=extraction.text;
 const oldChrome=globalThis.chrome, oldFetch=globalThis.fetch;
 globalThis.chrome={runtime:{id:'extension',getURL:p=>'chrome-extension://extension/'+p,onInstalled:{addListener(){}},onMessage:{addListener:f=>listeners.push(f)},sendMessage:async()=>{}},
 storage:{local:{get:async()=>structuredClone(settings)}},tabs:{query:async()=>[tab]},action:{onClicked:{addListener(){}}},
 scripting:{executeScript:async opts=>[{result:opts.files?extraction:null}]}};
 globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({choices:[{message:{content:'invalid output'}}]}));};
 try {
 await import('../src/sw.js?security'); const handle=listeners[0];
 const sender={id:'extension',url:chrome.runtime.getURL('panel/index.html')};
 const request=message=>new Promise(resolve=>{const waiting=handle(message,sender,resolve);if(!waiting)resolve(undefined);});
 assert.equal(handle({type:'CLAIM_ANALYSIS'},{...sender,tab},()=>{}),false);
 assert.equal(handle({type:'CLAIM_ANALYSIS'},{...sender,id:'foreign'},()=>{}),false);
 for(const message of [{type:'BRIDGE_CONNECT'},{type:'BRIDGE_RPC',method:'tools/call'},{type:'BRIDGE_RPC',method:'tunnel/open'}]) {
  for(const invalidSender of [{...sender,id:'foreign'},{...sender,tab},{...sender,url:chrome.runtime.getURL('src/options.html')},{...sender,url:'https://evil.test'}, {id:'extension'}]) {
   assert.equal(handle({...message,origin:sender.url},invalidSender,()=>assert.fail('Unauthorized callback')),false);
  }
 }
 assert.equal((await request({type:'CLAIM_ANALYSIS'})).ok,false); assert.equal(calls,0);
 const savedUrl=tab.url; delete tab.url;
 const unavailable=await request({type:'PREPARE_ANALYSIS'});
 assert.equal(unavailable.ok,false); assert.match(unavailable.error,/Click the CaseLens toolbar icon/i); assert.equal(calls,0);
 tab.url=savedUrl;
 extraction.text=''; const empty=await request({type:'PREPARE_ANALYSIS'}); assert.equal(empty.ok,false); assert.match(empty.error,/No readable text/); assert.equal(calls,0); extraction.text=originalText;
 delete settings.apiKey; const missing=await request({type:'PREPARE_ANALYSIS'}); assert.equal(missing.ok,false); assert.match(missing.error,/Set your LLM key in options/); assert.equal(calls,0); settings.apiKey='fake';
 const p=await request({type:'PREPARE_ANALYSIS'}); assert.equal(p.ok,true); assert.equal(p.result.host,'api.openai.com'); assert.equal(calls,0);
 assert.equal((await request({type:'CLAIM_ANALYSIS',id:p.result.id,allowed:false})).ok,false); assert.equal(calls,0);
 assert.equal((await request({type:'CLAIM_ANALYSIS',id:p.result.id,allowed:true})).ok,false);
 const next=await request({type:'PREPARE_ANALYSIS'}); const claimed=await request({type:'CLAIM_ANALYSIS',id:next.result.id,allowed:true});
 assert.equal(claimed.ok,true); assert.equal(calls,0);
 assert.equal((await request({type:'CLAIM_ANALYSIS',id:next.result.id,allowed:true})).ok,false);
 const {runApprovedAnalysis}=await import('../panel/run-analysis.js');
 await assert.rejects(runApprovedAnalysis(claimed.result), error=>error.rawOutput==='invalid output');
 assert.equal(calls,2); assert.equal(claimed.result.extraction.text,extraction.text);
 } finally {globalThis.chrome=oldChrome;globalThis.fetch=oldFetch;}
});


test('a real toolbar action opens the panel without Chrome’s automatic toggle', async () => {
 const oldChrome=globalThis.chrome;
 let installed, startup, clicked;
 const behavior=[], opened=[];
 globalThis.chrome={
  runtime:{onInstalled:{addListener:f=>{installed=f;}},onStartup:{addListener:f=>{startup=f;}},onMessage:{addListener(){}},getURL:p=>'chrome-extension://extension/'+p},
  storage:{local:{}}, action:{onClicked:{addListener:f=>{clicked=f;}}},
  sidePanel:{setPanelBehavior:async options=>behavior.push(options),open:async options=>opened.push(options)},
 };
 try {
  await import('../src/sw.js?toolbar-action');
  await installed();
  await startup();
  assert.deepEqual(behavior,[{openPanelOnActionClick:false},{openPanelOnActionClick:false}]);
  await clicked({id:7});
  await clicked({});
  assert.deepEqual(opened,[{tabId:7}]);
 } finally {globalThis.chrome=oldChrome;}
});

test('panel request extracts an article, repairs provider evidence, saves the case and exports the quote', async () => {
 const oldChrome=globalThis.chrome, oldFetch=globalThis.fetch;
 const tab={id:7,windowId:22,url:'https://example.test/fixture'};
 const {loadFixture}=await import('./helpers/load-fixture.mjs');
 const {extractPage}=await import('../src/extract.js');
 const fixture=await loadFixture('article.html',{url:tab.url});
 const extraction=await extractPage(fixture.document,{url:tab.url,...fixture.adapters});
 const text='A second paragraph reports additional verified details and context.';
 const block=extraction.blocks.find(b=>b.text.includes(text));
 assert.ok(block);
 let handle; const calls=[];
 globalThis.chrome={
  runtime:{id:'extension',getURL:p=>'chrome-extension://extension/'+p,onInstalled:{addListener(){}},onMessage:{addListener:f=>{handle=f;}}},
  storage:{local:{get:async()=>({provider:'openai',model:'test',apiKey:'fake'})}},
  tabs:{query:async()=>[tab]},action:{onClicked:{addListener(){}}},
  scripting:{executeScript:async opts=>[{result:opts.files?extraction:null}]},
 };
 globalThis.fetch=async(_url,opts)=>{
  calls.push(JSON.parse(opts.body));
  const prompt=calls[0].messages[1].content;
  const entries=JSON.parse(prompt.split('\n').find(line=>line.startsWith('[{"ref"')));
  const ref=entries.find(entry=>entry.text===text)?.ref;
  assert.ok(ref);
  const evidence_spans=calls.length===1 ? [{block_id:block.id,quote:'The paragraph is paraphrased'}] : [{ref}];
  const entity={id:'e1',name:'A second paragraph',type:'document',aliases:[],confidence:0.9,mentions:1,evidence_spans};
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({entities:[entity],relations:[],events:[],claims:[]})}}]}));
 };
 try {
  await import('../src/sw.js?passage-integration');
  const sender={id:'extension',url:chrome.runtime.getURL('panel/index.html')};
  const request=msg=>new Promise(resolve=>assert.equal(handle(msg,sender,resolve),true));
  const prepare=await request({type:'PREPARE_ANALYSIS'});
  assert.equal(prepare.ok,true);
  assert.equal(calls.length,0);
  const claim=await request({type:'CLAIM_ANALYSIS',id:prepare.result.id,allowed:true});
  assert.equal(claim.ok,true);
  assert.equal(calls.length,0);
  const {runApprovedAnalysis}=await import('../panel/run-analysis.js');
  const final={result:await runApprovedAnalysis(claim.result)};
  assert.equal(calls.length,2);
  assert.deepEqual(final.result.analysis.entities[0].evidence_spans,[{block_id:block.id,quote:text,note:''}]);
  assert.equal(final.result.analysis.page_facts.url,tab.url);
  const {createCaseFlow}=await import('../panel/case-flow.js');
  const {createChartView}=await import('../panel/view.js');
  const target=fixture.document.createElement('div');
  const data={}; let blob, exported;
  const local={get:async key=>({[key]:structuredClone(data[key])}),set:async patch=>Object.assign(data,structuredClone(patch))};
  const view=createChartView(target,{URL:{createObjectURL:b=>(blob=b,'blob:case'),revokeObjectURL(){}},chrome:{downloads:{async download(){exported=JSON.parse(await blob.text());}}}});
  const flow=createCaseFlow({storage:local,render:(record,blocks)=>view.setCase(record,blocks)});
  await flow.init();
  await flow.accept(final.result);
  view.selectTab('raw');
  await view.exportRawCase();
  assert.equal(exported.analyses.length,1);
  assert.equal(exported.entities[0].evidence_spans[0].quote,text);
  assert.ok(!Object.hasOwn(exported.entities[0].evidence_spans[0],'block_id'));
  view.destroy();
 } finally {globalThis.chrome=oldChrome;globalThis.fetch=oldFetch;}
});
