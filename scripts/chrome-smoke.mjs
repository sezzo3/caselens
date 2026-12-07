import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {readdir,readFile,mkdtemp,mkdir,cp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=await mkdtemp(join(tmpdir(),'caselens-chrome-'));
const repo=fileURLToPath(new URL('../',import.meta.url));
await mkdir(join(root,'extension'));await mkdir(join(root,'downloads'));
for(const name of ['manifest.json','assets','src','panel','vendor']){
 await cp(join(repo,name),join(root,'extension',name),{recursive:true});
}
console.log('Synthetic Chrome test files: '+root);
const data=[];
const autoResearchRequests=[];
const indexCalls=[];
const indexQuote='The fixture notice was issued on 6 December 2026.';
const wikiQuote='The fictional port was referred to in an older encyclopedia entry.';
const delayMs=Number(process.env.CASELENS_DELAY_MS || (process.env.CASELENS_SLOW_MODEL === "1" ? 33000 : 0));
const catalogs=[];
const useBatches=process.env.CASELENS_BATCH_TEST === '1';
const mid=useBatches?Array.from({length:170},(_,i)=>`<p>Entry ${i}: ${'the local records show a distinct synthetic inspection report for this scheduled hearing '.repeat(3)}</p>`).join('')+'<p>The final synthetic hearing concluded at the tail marker.</p>':'';
const html='<html><body><main><h1>Case chronology</h1>'+Array.from({length:5},(_,i)=>'<div><p>Alice <strong>met Bob '+i+'</strong> in April; the hearing notes were available to the committee'+(i<3?'; '+Array.from({length:3},(_,n)=>'Public record '+(n+1)+' included findings and background notes for the investigators').join('; ')+'; End of shared source passage '+i+'.':'.')+'</p></div>').join('')+mid+'<table><tr><th>Date</th><th>Action</th></tr><tr><td>30 January 2026</td><td>Records released</td></tr></table></main></body></html>';
const server=createServer((req,res)=>{
 if(req.url==='/v1/models'){
  catalogs.push({method:req.method,authorization:req.headers.authorization});
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({data:[{id:'synthetic-check'},{id:'synthetic-alternate'}]}));return;
 }
 if(req.url==='/v1/chat/completions'){
  let body='';req.on('data',c=>body+=c);
  req.on('end',()=>{const request=JSON.parse(body);res.setHeader('content-type','application/json');
   const system=request.messages[0].content;
   if (/^Write up to three distinct short text queries|^Identify relevant verbatim passages/.test(system)) {
    autoResearchRequests.push(request);
    const result=system.startsWith('Write up to') ? {queries:['fictional port public notice']} : {findings:[
     {sourceId:1,quote:wikiQuote,date:'1950-01-01'},
     {sourceId:2,quote:indexQuote,date:'2026-12-06'},
    ]};
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}));return;
   }
   data.push(request);
   const passages=JSON.parse(data.at(-1).messages[1].content.split('\n').find(line=>line.startsWith('[{"ref"')));
   const intro=passages.find(x=>x.text.includes('Alice met Bob 0'));
   if (!intro) {
    const tail=passages.find(x=>x.text.includes('The final synthetic hearing concluded'));
    const claims=tail?[{id:'c1',statement:'The final synthetic hearing concluded at the tail marker.',made_by:null,about:null,stance:'neutral',confidence:.9,evidence:[{ref:tail.ref}]}]:[];
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({entities:[],claims,relations:[],events:[]})}}]}));
    return;
   }
   const ref=intro.ref;
   const sharedEvidence = passages.filter(x=>/Alice met Bob [0-2] in April/.test(x.text)).map(x=>({ref:x.ref}));
   const entity={id:'e1',name:'Alice',type:'person',aliases:[],confidence:0.9,mentions:1,evidence_spans:sharedEvidence};
   const extra = Array.from({length:13},(_,i)=>({...entity,id:'e'+(i+2),type:'org',
    name:i===0?'Regional Investigation and Oversight Committee for Public Records':`Synthetic Evidence Office ${i}`}));
   const events=Array.from({length:3},(_,i)=>({id:'v'+i,date:`2026-01-${20+i}`,date_precision:'day',confidence:0.9,entities:['e1'],
    description:`The committee released a detailed set of documents for the public review. The summary includes the full sequence of events, supporting context and a complete description that must not be shortened or hidden behind a tooltip. Entry ${i+1}.`,evidence:[{ref}]}));
   setTimeout(()=>res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({entities:[entity,...extra],claims:[{id:'claim-1',statement:'The records were reviewed.',made_by:'e1',about:'e2',stance:'contradict',confidence:.9,evidence:[{ref}]}],relations:[],events})}}]})),delayMs);
  });return;
 }
 res.setHeader('content-type','text/html');res.end(req.url==='/next'?'<html><body><main><h1>Follow-up chronology</h1><p>The official records were issued separately. This is the second synthetic page.</p></main></body></html>':html.replace('</main>','<a rel="next" href="/next">Next page</a></main>'));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/fixture';
const chrome=spawn(process.env.CHROME_BINARY || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
 ['--headless','--window-size=1240,940','--no-first-run','--disable-gpu','--disable-background-networking','--enable-unsafe-extension-debugging','--remote-debugging-pipe','--user-data-dir='+root+'/profile','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
let sequence=0,buffer='';const active=new Map(); const runtimeErrors=[]; const fixtureResponses = new Map();
function call(method,params={},sessionId){return new Promise((resolve,reject)=>{
 const id=++sequence;const timer=setTimeout(()=>{active.delete(id);reject(Error(method+' timed out'));},5000);
 active.set(id,{resolve,reject,timer,method});chrome.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0');
});}
chrome.stdio[4].on('data',piece=>{buffer+=piece.toString();
 while(buffer.includes('\0')){const split=buffer.indexOf('\0');const reply=JSON.parse(buffer.slice(0,split));buffer=buffer.slice(split+1);
 if(reply.method==='Fetch.requestPaused' && fixtureResponses.has(reply.sessionId)){
  const entry=fixtureResponses.get(reply.sessionId);
  const {body,contentType,headers=[]}=typeof entry==='function' ? entry(reply.params.request) : {body:entry,contentType:'text/html; charset=utf-8'};
  void call('Fetch.fulfillRequest',{requestId:reply.params.requestId,responseCode:200,
    responseHeaders:[{name:'Content-Type',value:contentType},...headers],
    body:Buffer.from(body).toString('base64')},reply.sessionId).catch(e=>runtimeErrors.push(e.message));
 }
 if(reply.method==='Runtime.exceptionThrown') runtimeErrors.push(reply.params.exceptionDetails.exception?.description || reply.params.exceptionDetails.text);
 if(reply.method==='Log.entryAdded' && reply.params.entry.level==='error' && reply.params.entry.source==='security') runtimeErrors.push(reply.params.entry.text);
 const match=active.get(reply.id);if(!match)continue;
 active.delete(reply.id);clearTimeout(match.timer);
 if(reply.error)match.reject(Error(match.method+': '+reply.error.message));else match.resolve(reply.result);
 }
});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const version=await call('Browser.getVersion');console.log(version.product);
 const loaded=await call('Extensions.loadUnpacked',{path:root+'/extension'}); const id=loaded.id; assert.ok(id);
 console.log('Fresh Chrome profile accepted the exact unpacked runtime');
 const target=await call('Target.createTarget',{url,forTab:true});
 await wait(350);
 const pageTarget=(await call('Target.getTargets')).targetInfos.find(t=>t.type==='page' && t.url===url);
 assert.ok(pageTarget,'synthetic page target');
 const page=await call('Target.attachToTarget',{targetId:pageTarget.targetId,flatten:true});
 await wait(250);
 const proto=await call('Runtime.evaluate',{expression:'document.querySelector("h1").textContent',returnByValue:true},page.sessionId);
 assert.equal(proto.result.value,'Case chronology');
 const worker=(await call('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url.includes(id));
 assert.ok(worker,'CaseLens service worker started');
 const sw=await call('Target.attachToTarget',{targetId:worker.targetId,flatten:true});
 await call('Runtime.evaluate',{expression:`chrome.storage.local.set({provider:"local",baseUrl:${JSON.stringify(url.replace('/fixture','/v1'))},model:"synthetic-check"})`,awaitPromise:true},sw.sessionId);
 const optionsTarget=await call('Target.createTarget',{url:`chrome-extension://${id}/src/options.html`});
 const os=(await call('Target.attachToTarget',{targetId:optionsTarget.targetId,flatten:true})).sessionId;
 const opt=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},os)).result.value;
 for(let i=0;i<40 && (await opt('document.querySelector("#options-form")?.hidden'))!==false;i++) await wait(100);
 assert.equal(await opt('document.querySelector("#model").tagName'),'SELECT');
 assert.equal(await opt('document.querySelector("#model").disabled'),true);
 await opt('document.querySelector("#test-connection").click()');
 for(let i=0;i<50 && (await opt('document.querySelector("#model")?.disabled'))!==false;i++) await wait(100);
 assert.deepEqual(await opt('Array.from(document.querySelector("#model").options,o=>o.value)'),['','synthetic-alternate','synthetic-check']);
 assert.deepEqual(catalogs,[{method:'GET',authorization:undefined}]);
 assert.equal(data.length,0,'model discovery never requested inference');
 await opt('document.querySelector("#model").value="synthetic-alternate"; document.querySelector("#options-form").requestSubmit()');
 for(let i=0;i<40 && (await opt('document.querySelector("#options-status").textContent'))!=='Settings saved locally.';i++) await wait(50);
 const savedModel=await call('Runtime.evaluate',{expression:'chrome.storage.local.get("model").then(v=>v.model)',returnByValue:true,awaitPromise:true},sw.sessionId);
 assert.equal(savedModel.result.value,'synthetic-alternate');
 await call('Target.closeTarget',{targetId:optionsTarget.targetId});
 await call('Target.activateTarget',{targetId:pageTarget.targetId});
 console.log('Options discovered and saved a selected model without sending an analysis prompt');
 try{await call('Extensions.triggerAction',{id,targetId:target.targetId});}catch(e){console.log('Native toolbar trigger:',e.message);}
 await wait(400);
 const targets=(await call('Target.getTargets')).targetInfos;
 const panel=targets.find(t=>t.url===`chrome-extension://${id}/panel/index.html`);
 assert.ok(panel,'Native side panel target was not exposed');
 const world=await call('Page.createIsolatedWorld',{frameId:(await call('Page.getFrameTree',{},page.sessionId)).frameTree.frame.id,worldName:'synthetic-extractor-test'},page.sessionId);
 const {readFile}=await import('node:fs/promises');
 const bundle=await readFile(root+'/extension/src/extract.iife.js','utf8');
 const extracted=await call('Runtime.evaluate',{expression:bundle,contextId:world.executionContextId,awaitPromise:true,returnByValue:true},page.sessionId);
 const x=extracted.result.value;assert.ok(x,'packaged extractor returned a result');
 assert.ok(x.blocks.some(b=>b.text.includes('Alice met Bob 0 in April')));
 assert.equal(x.tables[0].rows[0].Action,'Records released');
 console.log('Packaged Chrome extractor retained heading, complete paragraphs, and structured dates');
 if(panel){
  const session=(await call('Target.attachToTarget',{targetId:panel.targetId,flatten:true})).sessionId;
  await call('Runtime.enable',{},session);
  await call('Log.enable',{},session);
  const evaluate=async expression=>(await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},session)).result.value;
  const ssh = await evaluate(`(() => {
    const advanced = document.querySelector('.advanced-tools');
    advanced.open = true;
    document.querySelector('[data-action="open-tunnel"]').click();
    const b = document.querySelector('#bridge-view');
    const result = {feedback:b.querySelector('[data-role="bridge-feedback"]').textContent,
      visible:b.querySelector('[data-role="bridge-feedback"]').getBoundingClientRect().height>0,
      confirmation:!b.querySelector('[data-role="confirmation"]').hidden};
    advanced.open = false;
    return result;
  })()`);
  assert.match(ssh.feedback,/Provider options.*Other providers do not need SSH/);
  assert.equal(ssh.visible,true);
  assert.equal(ssh.confirmation,false);
  console.log('Unconfigured SSH shows in-panel guidance without a confirmation or runtime exception.');
  const validation = await evaluate(`(async () => {
    const {createBridgeView} = await import('./bridge-view.js');
    const host = document.createElement('section');
    document.body.append(host);
    const calls = [];
    const view = createBridgeView(host,{request: async method => {
      calls.push(method);
      return {tools:[{server:'fixture',name:'fixture'}]};
    }},{ssh:{host:'   '}});
    const q = (role) => host.querySelector('[data-role="' + role + '"]');
    const click = (action) => host.querySelector('[data-action="' + action + '"]').click();
    click('open-tunnel');
    const blankBlocked = q('confirmation').hidden && calls.length === 0
      && q('bridge-feedback').textContent.includes('Provider options');
    await view.refresh();
    click('run');
    q('output').textContent = 'Previous output';
    q('confirmation-args').value = 'invalid';
    click('confirm');
    const invalid = {message:q('confirmation-feedback').textContent, visible:q('confirmation-feedback').getBoundingClientRect().height>0,
      stillOpen:!q('confirmation').hidden, focused:document.activeElement===q('confirmation-args'), prior:q('output').textContent};
    host.remove();
    return {blankBlocked,invalid,calls};
  })()`);
  assert.deepEqual(validation,{
    blankBlocked:true,
    invalid:{message:'Enter the tool arguments as a valid JSON object.',visible:true,stillOpen:true,focused:true,prior:'Previous output'},
    calls:['tools/list'],
  });
  console.log('Whitespace SSH host and invalid confirmation JSON both stay local with actionable guidance.');

  await evaluate('document.querySelector("#analyse-button").click()');
  assert.match(await evaluate('document.querySelector("#analysis-destination").textContent'),/127\.0\.0\.1.*synthetic-alternate/);
  assert.equal(await evaluate('Boolean(document.querySelector("#analysis-confirmation, [data-action=allow]"))'),false);
  let saved=false;
  const responseStart=Date.now();
  for(let i=0;i<40+Math.ceil(delayMs/100);i++){
   const status=await evaluate('document.querySelector("#status").textContent');
   if(status?.startsWith('Analysis complete')){
    if(useBatches) {
     assert.ok(data.length>1);
     assert.match(data.at(-1).messages[1].content,/tail marker/);
     assert.match(status,/Sent all \d+ captured passages/);
     assert.match(await evaluate('document.querySelector(".data-provenance").textContent'),/1 saved analyses/);
    } else assert.equal(data.length,1);
    assert.ok(data.every(request=>request.model==='synthetic-alternate'));saved=true;break;
   }
   await wait(100);
  }
  assert.ok(saved,await evaluate('document.querySelector("#status").textContent'));
  assert.ok(Date.now()-responseStart >= delayMs-1000);
  console.log(`Native panel saved one analysis after ${data.length} loopback request(s) after ${Math.round((Date.now()-responseStart)/1000)}s`);
  assert.equal(await evaluate('Boolean(document.querySelector("svg.entity-graph"))'),true);
  assert.equal(await evaluate('Boolean(document.querySelector(".graph-depth-plane"))'),true);
  assert.match(await evaluate('document.querySelector(".entity-node circle").style.fill'),/^url\(/);

  const ui = await evaluate('({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,counts:[...document.querySelectorAll(".evidence-metrics dd")].map(n=>n.textContent),captureClosed:!document.querySelector(".advanced-tools").open})');
  assert.deepEqual(ui.counts,['14','3',useBatches?'2':'1']);
  assert.equal(ui.captureClosed,true);
  assert.ok(ui.scroll<=ui.width+1,`CaseLens panel has horizontal page overflow: ${JSON.stringify(ui)}`);
  if (process.env.CASELENS_PANEL_SCREENSHOT) {
   const dims=await evaluate('({width:innerWidth,height:innerHeight})');
   const screenshot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},session);
   await writeFile(process.env.CASELENS_PANEL_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
   console.log('Captured the analysis panel at '+JSON.stringify(dims));
  }

  const bubble = await evaluate(`(() => {
    const node = [...document.querySelectorAll('.entity-node')].find(node => node.getAttribute('aria-label').startsWith('Alice,'));
    node.querySelector('circle').scrollIntoView({block:'center'});
    const r=node.querySelector('circle').getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',...bubble},session);
  assert.equal(await evaluate('document.querySelector(".entity-reader").open'),false);
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...bubble,button:'left',clickCount:1},session);
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',...bubble,button:'left',clickCount:1},session);
  assert.equal(await evaluate('document.querySelector(".entity-reader").open'),true);
  await evaluate('document.querySelector(".entity-reader").style.maxHeight="300px"'); // Simulate a short side panel.
  const body = await evaluate(`(() => {
    const b=document.querySelector('.entity-reader-body'), r=b.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2,overflow:b.scrollHeight>b.clientHeight,last:b.querySelector('blockquote:last-of-type').textContent};
  })()`);
  assert.ok(body.overflow);
  assert.match(body.last,/End of shared source passage 2/);
  const closePoint = () => evaluate(`(() => {
    const r=document.querySelector('.entity-reader-close').getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  const beforeScroll = await closePoint();
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:5},session);
  await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:body.x,y:body.y,deltaX:0,deltaY:5000},session);
  await wait(200);
  assert.equal(await evaluate('document.querySelector("#entity-reader-title").textContent'),'Alice');
  assert.ok(await evaluate(`(() => {
    const b=document.querySelector('.entity-reader-body'), q=b.querySelector('blockquote:last-of-type');
    return b.scrollTop>0 && q.getBoundingClientRect().bottom<=b.getBoundingClientRect().bottom+1;
  })()`),'the end of the last quote is visible after scrolling');
  assert.deepEqual(await closePoint(),beforeScroll,'close stays in the header');
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...beforeScroll,button:'left',clickCount:1},session);
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',...beforeScroll,button:'left',clickCount:1},session);
  assert.equal(await evaluate('document.querySelector(".entity-reader").open'),false);
  console.log('Entity bubble evidence stays pinned, scrolls to the last quote, and closes with the fixed X.');

  await evaluate('document.querySelector("[data-tab=timeline]").click()');
  assert.equal(await evaluate('Boolean(document.querySelector("svg.timeline-chart"))'),true);
  assert.ok(await evaluate('document.querySelectorAll("svg.timeline-chart radialGradient").length'));
  assert.equal(await evaluate('document.querySelector(".timeline-chart").getBoundingClientRect().bottom < document.querySelector(".timeline-list").getBoundingClientRect().top'), true);
  assert.equal(await evaluate('document.querySelectorAll(".timeline-disclosure[open]").length'),0);
  await evaluate('document.querySelector(".timeline-event circle").dispatchEvent(new MouseEvent("click",{bubbles:true}))');
  assert.equal(await evaluate('document.querySelectorAll(".timeline-disclosure[open]").length'),1);
  await evaluate('document.querySelector(".timeline-disclosure[open] summary").click()');
  assert.equal(await evaluate('document.querySelectorAll(".timeline-disclosure[open]").length'),0);

  if (process.env.CASELENS_TIMELINE_SCREENSHOT) {
   await evaluate('document.querySelector("svg.timeline-chart").scrollIntoView({block:"center"})');
   const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},session);
   await writeFile(process.env.CASELENS_TIMELINE_SCREENSHOT,Buffer.from(shot.data,'base64'));
  }

  await evaluate('document.querySelector("[data-tab=claims]").click()');
  const stance=await evaluate(`(() => {
    const matrix=document.querySelector('.claim-overview'),label=matrix.querySelector('.matrix-column-label');
    const word=matrix.querySelector('.stance-word');
    return {open:matrix.open,first:matrix.getBoundingClientRect().top < document.querySelector('.finding-list').getBoundingClientRect().top,writing:getComputedStyle(label).writingMode,size:getComputedStyle(label).fontSize,word:getComputedStyle(word).whiteSpace};
  })()`);
  assert.deepEqual(stance,{open:true,first:true,writing:'vertical-rl',size:'10px',word:'nowrap'});

  await evaluate('document.querySelector("[data-tab=correlations]").click()');
  const heat = await evaluate(`(() => {
   const scroll=document.querySelector('.heatmap-scroll'), title=document.querySelectorAll('.heatmap-column-label')[1];
   const before=document.querySelector('.heatmap-row-label').getBoundingClientRect().left;
   scroll.scrollLeft=124;
   const after=document.querySelector('.heatmap-row-label').getBoundingClientRect().left;
   return {width:scroll.clientWidth, scrollWidth:scroll.scrollWidth, rotated:getComputedStyle(title).writingMode, intact:title.textContent, rowMove:Math.abs(before-after), wrap:getComputedStyle(title).whiteSpace, font:getComputedStyle(title).fontSize, fits:title.scrollHeight<=title.clientHeight+1&&title.scrollWidth<=title.clientWidth+1};
  })()`);
  assert.equal(heat.rotated,'vertical-rl');
  assert.equal(heat.wrap,'normal');
  assert.equal(heat.font,'10px');
  assert.equal(heat.fits,true,JSON.stringify(heat));
  assert.match(heat.intact,/Regional Investigation and Oversight Committee/);
  assert.ok(heat.scrollWidth>heat.width && heat.rowMove<2,JSON.stringify(heat));
  const triggerPoint = await evaluate(`(() => {
    const trigger = document.querySelector('[data-pair="e1:e2"] .heatmap-trigger') || document.querySelector('.heatmap-trigger');
    trigger.scrollIntoView({block:'center',inline:'center'});
    const rect = trigger.getBoundingClientRect();
    return {x:rect.x+rect.width/2, y:rect.y+rect.height/2, label:trigger.getAttribute('aria-label')};
  })()`);
  const {x,y,label} = triggerPoint;
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y},session);
  assert.equal(await evaluate('document.querySelector(".heatmap-reader").open'),false,'hover must not replace evidence');
  await call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1},session);
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1},session);
  assert.equal(await evaluate('document.querySelector(".heatmap-reader").open'),true);
  await evaluate('document.querySelector(".heatmap-reader").style.maxHeight = "320px"'); // Exercise a compact viewport.
  const selected = await evaluate('document.querySelector("#heatmap-reader-title").textContent');
  const reader = await evaluate(`(() => {
    const r=document.querySelector('.heatmap-reader-passages'), b=r.getBoundingClientRect();
    return {x:b.x+b.width/2,y:b.y+b.height/2,overflow:r.scrollHeight>r.clientHeight,text:r.textContent};
  })()`);
  assert.ok(reader.overflow,JSON.stringify(reader));
  assert.match(reader.text,/End of shared source passage 2/);
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:5},session);
  assert.equal(await evaluate('document.querySelector("#heatmap-reader-title").textContent'),selected);
  await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:reader.x,y:reader.y,deltaX:0,deltaY:5000},session);
  await wait(200);
  assert.ok(await evaluate(`(() => {
    const r=document.querySelector('.heatmap-reader-passages');
    return r.scrollTop>0 && r.scrollTop+r.clientHeight>=r.scrollHeight-2;
  })()`),'real wheel event reaches the bottom');
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27},session);
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27},session);
  await wait(100);
  assert.equal(await evaluate('document.querySelector(".heatmap-reader").open'),false);
  assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'),label,'focus returns to the activated count');
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'},session);
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13},session);
  assert.equal(await evaluate('document.querySelector(".heatmap-reader").open'),true);
  assert.equal(await evaluate('document.querySelector(".heatmap-reader-passages").scrollTop'),0);
  await evaluate('document.querySelector(".heatmap-reader-close").click()');
  assert.equal(await evaluate('document.querySelector(".heatmap-reader").open'),false);
  console.log('Correlations evidence stays open, scrolls to the end, and restores focus on close.');

  if(process.env.CASELENS_HEATMAP_SCREENSHOT) {
   await evaluate(`(() => {const grid=document.querySelector('.heatmap-scroll');grid.scrollLeft=0;grid.scrollIntoView({block:'start'});})()`);
   const screenshot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false},session);
   await writeFile(process.env.CASELENS_HEATMAP_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
  }

  await evaluate('document.querySelector("[data-tab=entities]").click()');

  await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:root+'/downloads'});
  await evaluate('document.querySelector(".export-case").click()');
  let files=[];
  for(let i=0;i<60;i++){
   files=(await readdir(root+'/downloads')).filter(f=>f.endsWith('.html'));
   if(files.length)break;
   await wait(100);
  }
  assert.equal(files.length,1);const report=await readFile(root+'/downloads/'+files[0],'utf8');
  assert.match(report,/^<!doctype html>/i);
  assert.match(report,/complete description that must not be shortened or hidden behind a tooltip/);
  if(useBatches) assert.match(report,/The final synthetic hearing concluded at the tail marker/);
  const reportTarget=await call('Target.createTarget',{url:'file://'+root+'/downloads/'+files[0]});
  const reportSession=(await call('Target.attachToTarget',{targetId:reportTarget.targetId,flatten:true})).sessionId;
  await wait(200);
  const reportCheck=await call('Runtime.evaluate',{expression:`(()=>{document.querySelector('.graph a[href^="#entity-"]').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));return {full:document.querySelector('#timeline').textContent.includes('Entry 3.'),url:document.querySelector('#timeline a[target="_blank"]').href,targets:[...document.querySelectorAll('a[href^="#"]')].every(a=>document.getElementById(a.getAttribute('href').slice(1)))};})()`,returnByValue:true},reportSession);
  assert.equal(reportCheck.result.value.full,true);
  assert.equal(reportCheck.result.value.targets,true);
  assert.equal(reportCheck.result.value.url,url);
  const reportEval=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},reportSession)).result.value;
  const reportUi=await reportEval(`(() => {
    const event=document.querySelector('#timeline details'),trigger=document.querySelector('.hit a[aria-label]');
    const initiallyClosed=!event.open;
    event.querySelector('summary').click();
    const opened=event.open;
    event.querySelector('summary').click();
    trigger.focus();
    const tooltip=trigger.closest('.hit').querySelector('.count-preview');
    return {initiallyClosed,opened,closedAgain:!event.open,tooltip:tooltip.textContent,
      tooltipVisible:getComputedStyle(tooltip).visibility!=='hidden' && getComputedStyle(tooltip).display!=='none',
      col:document.querySelector('.heatmap-entity-name').textContent,
      sourceRegister:!!document.querySelector('#sources')};
  })()`);
  assert.equal(reportUi.initiallyClosed,true);
  assert.equal(reportUi.opened,true);
  assert.equal(reportUi.closedAgain,true);
  assert.equal(reportUi.sourceRegister,false);
  assert.equal(reportUi.tooltipVisible,true);
  assert.match(reportUi.tooltip,/Alice.*Regional Investigation.*3 shared passage/s);
  assert.match(reportUi.col,/Alice|Regional Investigation/);
  await reportEval('document.querySelector(".hit a[aria-label]").click()');
  await wait(200);
  assert.equal(await reportEval(`(() => {
    const t=document.getElementById(location.hash.slice(1));
    return Boolean(t?.closest('details')?.open);
  })()`),true,'clicking a count reveals its evidence');
  if (process.env.CASELENS_REPORT_PDF) {
    const styles = await call('Runtime.evaluate',{expression:`(() => ({
      overview:!!document.querySelector('#overview'),
      hasSourceRegister:!!document.querySelector('#sources'),
      sharedBlocks:document.querySelectorAll('.print-correlations .shared-passage').length,
      claimClosed:!document.querySelector('#claim-1 details').open
    }))()`,returnByValue:true},reportSession);
    assert.deepEqual(styles.result.value,{overview:true,hasSourceRegister:false,sharedBlocks:3,claimClosed:true});
    const exportedPdf = await call('Page.printToPDF',{
      preferCSSPageSize:true, printBackground:true, generateTaggedPDF:true, generateDocumentOutline:true
    },reportSession);
    assert.ok(exportedPdf.data.startsWith('JVBER'));
    await writeFile(process.env.CASELENS_REPORT_PDF,Buffer.from(exportedPdf.data,'base64'));
    console.log('Saved the actual Chrome print output of the exported case.');
  }
  await call('Target.closeTarget',{targetId:reportTarget.targetId});
  console.log('Native Export case downloaded exactly one offline HTML report with working evidence targets');
  await evaluate(`(() => { const p=document.querySelector('#capture-progress'); window.captureMeter=[]; new MutationObserver(()=>captureMeter.push([p.max,p.value])).observe(p,{attributes:true}); document.querySelector('#start-capture').click(); })()`);
  let completed;
  for(let i=0;i<60;i++){
   const status=await evaluate('document.querySelector("#status").textContent');
   if(status?.includes('stop=')){completed=status;break;}
   await wait(100);
  }
  assert.match(completed||await evaluate('document.querySelector("#status").textContent'),/stop=missing-next/);
  assert.ok(await evaluate('captureMeter.some(([max,value])=>max===5 && value>0)'));
  console.log('Native capture progress advanced and same-site pagination ended at the second page');
  if (process.env.CASELENS_RESEARCH_TEST === '1') {
   assert.equal(await evaluate('document.querySelector("#public-research").hidden'),false);
   await evaluate('document.querySelector("[data-research=toggle]").click()');
   const options = await evaluate(`(() => ({
     open:!document.querySelector('[data-research=options]').hidden,
     canStart:!document.querySelector('[data-research=start]').disabled,
     tools:[...document.querySelectorAll('input[name=research-tool]')].map(el=>el.value)
   }))()`);
   assert.deepEqual(options,{open:true,canStart:false,tools:['google','wayback','archive']});
   assert.equal(await evaluate('document.querySelector("[data-research=automated]").hidden'),false);
   assert.equal(await evaluate('document.querySelector("[data-auto-research=start]").disabled'),true);
   assert.match(await evaluate('document.querySelector("[data-auto-research=provider]").textContent'),/synthetic-alternate.*127\.0\.0\.1/);

   // Simulate consent in the synthetic profile; assert the actual panel requests only the two exact hosts.
   assert.equal(await evaluate(`(() => {
     window.fixtureIndexGrant=false;
     window.fixturePermissionRequests=[];
     chrome.permissions.request = async value => {
       window.fixturePermissionRequests.push(value);
       return window.fixtureIndexGrant;
     };
     return typeof chrome.permissions.request==='function';
   })()`),true);
   const activePages=async()=>(await call('Target.getTargets')).targetInfos.filter(t=>t.type==='page').map(t=>t.targetId).sort();
   const initialPages=await activePages();
   await evaluate(`(() => {
     const question=document.querySelector('[data-auto-research=question]');
     question.value='When did the fictional port issue its notice?';
     question.dispatchEvent(new Event('input'));
     document.querySelector('[data-auto-research=start]').click();
   })()`);
   assert.match(await evaluate('document.querySelector("[data-auto-research=status]").textContent'),/Nothing was sent to the model/);
   assert.equal(autoResearchRequests.length,0);
   fixtureResponses.set(session,request=>{
    const u=new URL(request.url);
    if(request.method!=='OPTIONS')indexCalls.push({url:u.href,headers:request.headers});
    const data=u.hostname==='en.wikipedia.org'
      ? {query:{pages:[{ns:0,lastrevid:12345,title:'Fictional Port',extract:wikiQuote}]}}
      : {results:[{title:'Public notice',abstract:indexQuote,html_url:'https://www.federalregister.gov/documents/2026/12/06/2026-12345/notice'}]};
    return {body:JSON.stringify(data),contentType:'application/json',
      headers:[{name:'Access-Control-Allow-Origin',value:'*'},{name:'Access-Control-Allow-Headers',value:'api-user-agent'}]};
   });
   await call('Fetch.enable',{patterns:[{urlPattern:'https://en.wikipedia.org/w/api.php*'},{urlPattern:'https://www.federalregister.gov/api/v1/documents.json*'}]},session);
   await evaluate('window.fixtureIndexGrant=true; document.querySelector("[data-auto-research=start]").click()');
   for(let i=0;i<60;i++){
    if(await evaluate('document.querySelector("[data-auto-research=output] blockquote")!==null'))break;
    await wait(100);
   }
   const researchText=await evaluate('document.querySelector("[data-auto-research=output]").textContent');
   assert.match(researchText,/Date mentioned in excerpt: 2026-12-06/);
   assert.match(researchText,/older encyclopedia entry/);
   assert.doesNotMatch(researchText,/1950/);
   assert.doesNotMatch(researchText,/independently verified event/);
   assert.ok(autoResearchRequests.length===2 && autoResearchRequests.every(request=>request.model==='synthetic-alternate'));
   assert.deepEqual(await evaluate('window.fixturePermissionRequests'),[
    {origins:['https://en.wikipedia.org/*','https://www.federalregister.gov/*']},
    {origins:['https://en.wikipedia.org/*','https://www.federalregister.gov/*']},
   ]);
   assert.equal(indexCalls.length,2);
   assert.ok(indexCalls.every(call=>!Object.keys(call.headers).some(key=>/^(authorization|cookie)$/i.test(key))));
   assert.deepEqual(await activePages(),initialPages,'no visible search tab was created');
   assert.match(await evaluate('document.querySelector(".data-provenance").textContent'),/1 saved analyses/);
   await call('Fetch.disable',{},session);
   fixtureResponses.delete(session);
   console.log('No-companion research denied without requests, used two fixed indexes and selected model after consent, and rejected unsupported date.');
   const countBefore = data.length;
   fixtureResponses.set(page.sessionId,html);
   await call('Fetch.enable',{patterns:[{urlPattern:'https://caselens-fixture.example.org/*'}]},page.sessionId);
   const navigation = await call('Page.navigate',{url:'https://caselens-fixture.example.org/source'},page.sessionId);
   assert.ok(!navigation.errorText,navigation.errorText);
   await wait(300);
   assert.equal((await call('Runtime.evaluate',{expression:'document.querySelector("h1")?.textContent',returnByValue:true},page.sessionId)).result.value,'Case chronology');
   try { await call('Extensions.triggerAction',{id,targetId:target.targetId}); }
   catch(e) { console.log('Native research toolbar trigger:',e.message); }
   await wait(200);
   await evaluate('document.querySelector("[data-research=review]").click()');
   for(let i=0;i<50;i++){
    if(await evaluate('!document.querySelector("[data-research=candidate]").hidden'))break;
    await wait(100);
   }
   assert.equal(await evaluate('document.querySelector("[data-research=candidate]").hidden'),false,await evaluate('document.querySelector("#status").textContent + " " + document.querySelector("#extraction-preview").textContent'));
   assert.ok(data.length>countBefore);
   assert.match(await evaluate('document.querySelector(".data-provenance").textContent'),/1 saved analyses/);
   assert.match(await evaluate('document.querySelector("[data-research=candidate-body]").textContent'),/End of shared source passage 2/);
   await evaluate('document.querySelector("[data-research=save]").click()');
   for(let i=0;i<30;i++){
    if(await evaluate('document.querySelector(".data-provenance").textContent.includes("2 saved analyses")'))break;
    await wait(100);
   }
   assert.match(await evaluate('document.querySelector(".data-provenance").textContent'),/2 saved analyses/);
   await call('Fetch.disable',{},page.sessionId);
   fixtureResponses.delete(page.sessionId);
   console.log('Public source review called only the fixture model, staged evidence, and saved only on explicit click.');
  }

  await evaluate('document.querySelector("#clear-case").click()');
  for(let i=0;i<40;i++){
   if(await evaluate('document.querySelector("#status").textContent.startsWith("Case cleared")'))break;
   await wait(50);
  }
  assert.equal(await evaluate('document.querySelector("#extraction-preview").hidden'),true);
  assert.match(await evaluate('document.querySelector(".data-provenance").textContent'),/0 saved analyses/);
  console.log('Clearing the synthetic case removed the saved analysis and capture preview');

 }
 assert.deepEqual(runtimeErrors, [], 'extension panel should report no exceptions or CSP errors');
}finally{chrome.kill();server.close();}
