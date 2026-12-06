import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import * as confirm from '../src/confirm.js';
import { createConfirmation } from '../panel/view.js';

test('analysis confirmation truth table: first, large, remembered, local and SSH',()=>{
 for (const provider of ['openai','anthropic','openrouter','llmgate','custom','local','ssh']) {
  const settings={provider,model:'gpt-4o-mini'};
  assert.equal(confirm.needsConfirmation({type:'analysis',chars:100},settings,{}),true,provider+' first');
  assert.equal(confirm.needsConfirmation({type:'analysis',chars:5000},settings,{seenProviders:[provider]}),!['local','ssh'].includes(provider),provider+' large');
  assert.equal(confirm.needsConfirmation({type:'analysis',chars:5000},settings,{rememberedProviders:[provider]}),false,provider+' remembered');
  assert.equal(confirm.needsConfirmation({type:'analysis',chars:100},settings,{seenProviders:[provider]}),false,provider+' subsequent');
 }
});
test('SSH always gates; MCP approvals are scoped to exact server/tool tuple',()=>{
 assert.equal(confirm.needsConfirmation({type:'ssh'}, {}, {rememberedProviders:['ssh']}),true);
 const action={type:'mcp',server:'s',name:'tool'};
 assert.equal(confirm.needsConfirmation(action,{},{}),true);
 assert.equal(confirm.needsConfirmation(action,{allowedTools:[['s','tool']]},{}),false);
 assert.equal(confirm.needsConfirmation({...action,server:'other'},{allowedTools:[['s','tool']]},{}),true);
});
test('approximate cost is positive for priced models and zero for local/SSH or unknown',()=>{
 assert.ok(confirm.estimateCost(4000,'gpt-4o-mini')>0);
 assert.equal(confirm.estimateCost(4000,'local'),0); assert.equal(confirm.estimateCost(4000,'ssh'),0);
 assert.equal(confirm.estimateCost(4000,'unknown'),0);
});
test('analysis card blocks, denies, remembers and renders untrusted fields as text',async()=>{
 const {document}=parseHTML('<section></section>'); const host=document.querySelector('section'); const gate=createConfirmation(host);
 const action={provider:'<img src=x>',model:'test',host:'example.test',chars:4001,cost:0.001};
 let settled=false; const denied=gate.ask(action).then(v=>{settled=true;return v;});
 await Promise.resolve(); assert.equal(settled,false); assert.equal(host.querySelector('img'),null);
 host.querySelector('[data-action="deny"]').click(); assert.deepEqual(await denied,{allowed:false,remember:false});
 const allowed=gate.ask(action); host.querySelector('input').checked=true; host.querySelector('[data-action="allow"]').click();
 assert.deepEqual(await allowed,{allowed:true,remember:true});
});
