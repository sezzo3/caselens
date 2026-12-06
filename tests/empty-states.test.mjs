import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { analyse } from '../src/llm.js';
import { tabUrlError, friendlyAnalysisError } from '../src/pdf/router.js';
import { createChartView, renderFailure } from '../panel/view.js';

test('failed validation retains raw output and scraped text, rendered inert in collapsibles', async () => {
 const text='Scraped evidence'; let calls=0;
 let failure;
 try { await analyse(text, {}, {provider:'openai',apiKey:'fake',model:'test'}, {fetchImpl:async()=>{calls++;return new Response(JSON.stringify({choices:[{message:{content:'<img src=x onerror=alert(1)>'}}]}));}}); } catch(error) { failure=error; }
 assert.equal(calls,2); assert.equal(failure.rawOutput,'<img src=x onerror=alert(1)>');
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section');
 renderFailure(host,{error:failure.message,rawOutput:failure.rawOutput,extraction:{text}},()=>{});
 assert.equal(host.querySelector('img'),null); assert.equal(host.querySelectorAll('details').length,2); assert.ok(host.textContent.includes(text));
});
test('missing key gives an options action and local/custom refused connections are friendly',async()=>{
 let opened=false; const {document}=parseHTML('<section></section>'); const host=document.querySelector('section');
 renderFailure(host,{error:'Set your LLM key in options'},()=>{opened=true;}); host.querySelector('button').click(); assert.equal(opened,true);
 for(const provider of ['local','custom']) await assert.rejects(analyse('text',{}, {provider,baseUrl:'http://127.0.0.1:11434/v1',model:'test'}, {fetchImpl:async()=>{throw new TypeError('ECONNREFUSED');}}),/is your local server running/i);
});
test('restricted pages and unreadable PDF retain friendly explanations',()=>{
 assert.match(tabUrlError('chrome://settings'),/cannot analyse/);
 assert.match(friendlyAnalysisError(new Error('denied'),'file:///private/test.pdf'),/Allow CaseLens access to file URLs/);
 assert.match(friendlyAnalysisError(new Error('No text layer found. OCR is not supported.')),/text layer.*OCR/);
});
test('charts with fewer than two entities have an explicit empty state',()=>{
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section'); const view=createChartView(host);
 view.setAnalysis({entities:[],events:[],relations:[],claims:[]},{});
 assert.match(host.textContent,/Not enough structured data on this page to chart\./); view.destroy();
});
