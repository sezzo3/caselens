import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import assert from 'node:assert/strict';
import { createAutomatedResearch, researchQuestion, runWebResearch, quotedDate } from '../panel/automated-research.js';
import { publicIPv4, researchUrl, robotsAllows, searchPublicIndex } from '../bridge/research.js';
import { searchPublicIndexes, publicIndexCitation, PUBLIC_INDEX_ORIGINS } from '../src/public-index.js';

const sources=[
 {href:'https://en.wikipedia.org/w/index.php?oldid=12345',title:'Port statement',text:'The port declared force majeure on 6 December 2026.'},
 {href:'https://www.federalregister.gov/documents/2026/12/06/2026-12345/synthetic-notice',title:'Official record',text:'The notice records a temporary port restriction.'}
];
const settings={provider:'llmgate',model:'chosen-model',apiKey:'synthetic'};
const dateQuestion='When did the port declare force majeure?';
function hooks(calls, options={}){
 return {
  search:async queries=>{calls.push({queries});return {results:[...sources,{href:'https://bad.example.com/',text:'Not an allowed record'}],checked:['Fixture']};},
  callModel:async (provider,options)=>{calls.push({provider,options});
   if(calls.length===1)return JSON.stringify({queries:['port force majeure official statement','port notice reporting December https://example.com/unapproved-secret']});
   return JSON.stringify({findings:[
    {sourceId:1,quote:sources[0].text,date:'2026-12-06'},
    {sourceId:2,quote:sources[1].text,date:'2028-05-01',summary:'Invented date 2028-05-01'},
    {sourceId:1,quote:'Invented quote that was never retrieved.',date:null},
   ]});
  },...options
 };
}
test('every supported provider stays selected throughout research; cites only exact page evidence',async()=>{
 const providers=[
  settings,{...settings,provider:'openai'},{...settings,provider:'anthropic'},{...settings,provider:'openrouter'},
  {provider:'custom',model:'chosen-model',baseUrl:'https://inference.example.org/v1',apiKey:'synthetic'},
  {provider:'local',model:'chosen-model'},
  {provider:'ssh',model:'chosen-model',ssh:{host:'host.example.org'},tunnelPort:9876},
 ];
 for(const config of providers){
  const calls=[];
  const result=await runWebResearch(dateQuestion,config,hooks(calls));
  assert.equal(calls.filter(call=>call.provider).length,2);
  assert.ok(calls.filter(call=>call.provider).every(call=>call.provider===config.provider && call.options.model===config.model));
  assert.equal(calls[0].options.messages[1].content,dateQuestion);
  assert.equal(calls[1].queries.length,2);
  assert.ok(!calls[1].queries.join(' ').includes('unapproved-secret'));
  assert.equal(result.sourceCount,2);
  assert.equal(result.findings.length,2);
  assert.deepEqual(result.findings.map(item=>item.evidence.quote),sources.map(row=>row.text));
  assert.deepEqual(result.findings.map(item=>item.date),['2026-12-06',null]);
  assert.ok(!JSON.stringify(result).includes('2028-05-01'));
 }
});
test('bad URLs are blocked, missing model keys cannot search, and no results do not create findings', async()=>{
 const calls=[];
 await assert.rejects(runWebResearch('public issue',{...settings,apiKey:''},hooks(calls)),/API key/);
 await assert.rejects(runWebResearch('https://example.com/?jwt=secret',settings,hooks(calls)),/access/);
 assert.deepEqual(calls,[]);
 assert.equal(researchQuestion('Check https://example.org/a?id=123#private'),'Check https://example.org/a?id=123');
 const result=await runWebResearch(dateQuestion,settings,hooks(calls,{search:async()=>({results:[]})}));
 assert.deepEqual(result.findings,[]);
 assert.equal(calls.filter(row=>row.provider).length,1);
});
test('fixed indexes need no AI credential and separate partial source failures',async()=>{
 const visited=[];
 const result=await searchPublicIndex(['public port'],{indexes:{names:['GDELT news','English Wikipedia']},lookupJson:async url=>{
  visited.push(url.href);
  if(url.hostname.includes('gdeltproject'))throw new Error('fixture unavailable');
  return {query:{search:[{pageid:1,title:'Fictional port'}]}};
 }});
 assert.equal(visited.length,2);
 assert.ok(visited.every(href=>!href.includes('synthetic')));
 assert.deepEqual(result.checked,['English Wikipedia']);
 assert.deepEqual(result.unavailable,['GDELT news']);
 assert.equal(result.results[0].url,'https://en.wikipedia.org/wiki/Fictional_port');
});
test('extension adapter sends fixed GETs without credentials and accepts only exact index citation forms',async()=>{
 const calls=[];
 const result=await searchPublicIndexes(['topic & hidden'], {fetchImpl:async (href,options) => {
   const url=new URL(href); calls.push({url,options});
   const body=url.hostname==='en.wikipedia.org' ? {query:{pages:[
    {ns:0,lastrevid:12345,title:'Entry',extract:sources[0].text},
    {ns:1,lastrevid:12346,title:'Talk page',extract:'Not suitable for citation.'},
   ]}} : {results:[
    {html_url:sources[1].href,title:'Notice',abstract:'<p>'+sources[1].text+'</p>'},
    {html_url:'https://other.example.org/documents/2026/12/06/2026-12345/notice',title:'Off-site',abstract:'Reject this returned authority.'},
   ]};
   return Response.json(body);
 }});
 assert.deepEqual(calls.map(c=>c.url.origin+'/*').sort(),[...PUBLIC_INDEX_ORIGINS].sort());
 assert.ok(calls.every(c=>c.options.credentials==='omit'&&c.options.redirect==='error'&&c.options.referrerPolicy==='no-referrer'));
 assert.ok(calls.every(c=>!Object.keys(c.options.headers).some(name=>name.toLowerCase()==='authorization')));
 assert.equal(calls[0].url.searchParams.get('gsrsearch'),'topic & hidden');
 assert.equal(calls[1].url.searchParams.get('conditions[term]'),'topic & hidden');
 assert.deepEqual(result.results.map(item=>[item.href,item.text]),sources.map(item=>[item.href,item.text]));
 assert.equal(result.checked.length,2);
 for(const href of ['https://en.wikipedia.org/w/index.php?oldid=123&redirect=http://bad','https://en.wikipedia.org/wiki/Unknown',
   sources[1].href+'#page',sources[1].href+'?x=1','https://www.federalregister.gov:8000/documents/2026/12/06/2026-12345/notice']) assert.equal(publicIndexCitation(href),null);
});
test('unsafe redirects and excessive bodies result in partial index availability rather than replacement sources',async()=>{
 const result=await searchPublicIndexes(['test'],{fetchImpl:async href=>{
   if(href.startsWith('https://en.wikipedia.org/'))return Response.json({query:{pages:[]}});
   return new Response('x'.repeat(256*1024+2),{headers:{'content-type':'application/json'}});
 }});
 assert.deepEqual(result.checked,['English Wikipedia']);
 assert.deepEqual(result.unavailable,['U.S. Federal Register']);
 assert.deepEqual(result.results,[]);
 const redirected=await searchPublicIndexes(['test'],{fetchImpl:async()=>Response.redirect('https://other.example.org/response')});
 assert.equal(redirected.unavailable.length,2);
});
test('calendar dates require an exact valid match inside the cited excerpt',()=>{
 assert.equal(quotedDate('2026-12-06','6 December 2026'), '2026-12-06');
 assert.equal(quotedDate('2026-12-06','The notice on December 6, 2026 applied.'), '2026-12-06');
 for(const quote of ['Sunday', '16 December 2026', 'December 6', '12/06/2026']) assert.equal(quotedDate('2026-12-06',quote),null);
 assert.equal(quotedDate('2026-02-31','The notice on 2026-02-31 applied.'),null);
});
test('public reader rejects local addresses and honors robots exclusions',()=>{
 for(const addr of ['127.0.0.1','169.254.169.254','10.0.0.1','192.168.1.1','172.31.1.1','100.64.0.1','::1']) assert.equal(publicIPv4(addr),false);
 assert.equal(publicIPv4('93.184.216.34'),true);
 for(const url of ['http://example.org/','https://localhost/','https://127.0.0.1/','https://internal.lan/','https://example.org:8888/'])assert.equal(researchUrl(url),null);
 assert.equal(researchUrl('https://example.org/public?id=123').href,'https://example.org/public?id=123');
 const robots='User-agent: *\nDisallow: /search\nAllow: /search/about';
 assert.equal(robotsAllows(robots,'/search?q=something'),false);
 assert.equal(robotsAllows(robots,'/search/about'),true);
});
test('choosing a case gap sends nothing; Start uses the chosen model and never opens a tab', async()=>{
 const {document,window}=parseHTML(readFileSync(new URL('../panel/index.html',import.meta.url),'utf8'));
 const root=document.querySelector('#public-research'),get=name=>root.querySelector('[data-auto-research="'+name+'"]');
 const calls=[];
 let ready=false;
 const controller=createAutomatedResearch(root,{
  readSettings:async()=>settings,requestIndexes:async()=>ready,
  openSource:()=>{calls.push('visible tab');},
  searchSources:()=>{},
  research:async (question,config)=>{assert.equal(config.provider,'llmgate');return runWebResearch(question,config,hooks(calls));}
 });
 controller.setEvents([{description:'The port declared force majeure.',date:''}],[]);
 controller.settingsStatus(settings);
 get('gap').lastElementChild.selected=true;
 get('gap').dispatchEvent(new window.Event('change'));
 assert.match(get('question').value,/The port declared force majeure/);
 assert.deepEqual(calls,[]);
 get('start').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,[]);
 assert.match(get('status').textContent,/Nothing was sent to the model/);
 ready=true;
 get('start').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.length,3);
 assert.ok(!calls.includes('visible tab'));
 assert.equal(get('output').querySelectorAll('blockquote').length,2);
 assert.match(get('status').textContent,/Nothing was saved/);
});
