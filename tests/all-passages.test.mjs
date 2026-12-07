import test from 'node:test';
import assert from 'node:assert/strict';
import { runApprovedAnalysis } from '../panel/run-analysis.js';
import { createCaseFlow } from '../panel/case-flow.js';
import { sourceBatches } from '../src/prompts.js';

const extraction = () => ({
  url:'https://example.test/capture', title:'Synthetic coverage',text:'captured',
  blocks:Array.from({length:238},(_,i)=>({id:`b${i}`,text:`Captured passage ${i} ${'records and evidence notes '.repeat(7)}`})),
});
const job=(extra={})=>({extraction:extraction(),settings:{provider:'local',model:'chosen-model'},...extra});
const response=(analysis)=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(analysis)}}]}));
const empty=()=>({entities:[],relations:[],events:[],claims:[]});
const extractPrompt=(request)=>JSON.parse(JSON.parse(request.body).messages[1].content.split('\n').find(l=>l.startsWith('[{"ref"')));
const storage=()=>{const map={};return {async get(key){return {[key]:structuredClone(map[key])};},async set(values){Object.assign(map,structuredClone(values));}};};

test('every one of 238 passages is submitted exactly once across normal batches and saved as one analysis',async()=>{
  const sent=[], progress=[];
  const input=job();
  const out=await runApprovedAnalysis(input,{
    onProgress:value=>progress.push(value),
    fetchImpl:async (_url,request)=>{
      assert.equal(JSON.parse(request.body).model,'chosen-model');
      const passages=extractPrompt(request);
      assert.ok(JSON.stringify(passages).length<=18000);
      sent.push(...passages);
      return response({...empty(),entities:[{id:'e1',type:'org',name:'Synthetic test unit',aliases:[],confidence:.9,mentions:1,evidence_spans:[{ref:passages[0].ref}]}]});
    },
  });
  assert.ok(progress.length>1);
  assert.deepEqual(out.coverage,{selected:238,total:238});
  assert.equal(new Set(sent.map(x=>x.ref)).size,238);
  assert.deepEqual(sent.map(x=>x.text),input.extraction.blocks.map(x=>x.text.trim()));
  const flow=createCaseFlow({storage:storage(),render(){}});
  await flow.init();
  const saved=await flow.accept(out);
  assert.equal(saved.analyses.length,1);
  assert.equal(saved.entities.length,1);
  assert.equal(saved.entities[0].evidence_spans.length,progress.length);
});

test('a failing later batch rejects the entire new page analysis',async()=>{
  let called=0;
  await assert.rejects(runApprovedAnalysis(job(),{fetchImpl:async()=>{
    if (++called===1) return response(empty());
    return new Response('rate-limited',{status:429});
  }}),/Batch 2 of .*No new analysis was saved/);
  assert.equal(called,2);
});

test('batched legacy syntax cannot cite a genuine quote from an unsent future batch',async()=>{
  const input=job(); let calls=0;
  await assert.rejects(runApprovedAnalysis(input,{fetchImpl:async()=>{
    calls++;
    return response({...empty(),entities:[{id:'e1',type:'org',name:'Unseen',aliases:[],confidence:.9,mentions:1,
      evidence_spans:[{block_id:'b237',quote:'Captured passage 237'}]}]});
  }}),/Batch 1 of .*validation failed/i);
  assert.equal(calls,2);
});

test('table cells stay together across a request boundary when the row fits',()=>{
  const src=[
    ...Array.from({length:82},(_,i)=>({id:'p'+i,text:'Article text '.repeat(15)})),
    {id:'cell-day',text:'30 January 2026',evidenceRow:'Table 1, row 1',evidenceColumn:'Date'},
    {id:'cell-action',text:'Records released',evidenceRow:'Table 1, row 1',evidenceColumn:'Action'},
  ];
  const batches=sourceBatches(src);
  const batch=batches.find(x=>[...x.refs.values()].some(a=>a.block_id==='cell-day'));
  assert.ok([...batch.refs.values()].some(a=>a.block_id==='cell-action'));
});
