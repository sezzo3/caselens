import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import { analysisDestination } from '../src/confirmation-session.js';

test('one-click Analyse displays a provider disclosure and has no analysis dialog', async()=>{
 const html=await readFile(new URL('../panel/index.html',import.meta.url),'utf8');
 const {document}=parseHTML(html);
 const button=document.querySelector('#analyse-button');
 const disclosure=document.getElementById(button.getAttribute('aria-describedby'));
 assert.ok(disclosure.querySelector('#analysis-destination'));
 assert.match(disclosure.textContent,/Clicking Analyse sends captured content/);
 assert.equal(document.querySelector('#analysis-confirmation'),null);
});

test('disclosed destination contains no credentials, and rejects invalid configuration',()=>{
 assert.deepEqual(analysisDestination({provider:'openai',model:'gpt-test',apiKey:'secret'}),
  {provider:'openai',model:'gpt-test',host:'api.openai.com'});
 assert.deepEqual(analysisDestination({provider:'ssh',model:'synthetic',ssh:{host:'test.example'}}),
  {provider:'ssh',model:'synthetic',host:'test.example'});
 assert.throws(()=>analysisDestination({provider:'custom',model:'test',baseUrl:'http://not-local.test/v1'}),/Invalid provider URL/);
});
