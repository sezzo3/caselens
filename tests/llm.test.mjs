import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, buildPageFacts } from '../src/llm.js';

const extraction = () => ({
  url: 'https://example.test/story', canonicalUrl: 'https://example.test/story',
  title: 'Story', publishedAt: '2025-01-02', sourceType: 'news',
  blocks: [{ id: 'b0', text: 'Alice met Bob in Paris on 2025-01-02.' }],
  analysisHints: { entities: [] },
});
const modelAnalysis = () => ({
  entities: [
    { id: 'e1', name: 'Alice', type: 'person', aliases: [], confidence: 0.9, mentions: 2,
      evidence_spans: [{ block_id: 'b0', quote: 'Alice met Bob', note: '' }] },
    { id: 'e2', name: 'Bob', type: 'person', aliases: [], confidence: 0.8, mentions: 1,
      evidence_spans: [{ block_id: 'b0', quote: 'Alice met Bob', note: '' }] },
  ],
  relations: [], events: [], claims: [],
});
const jsonResponse = (analysis = modelAnalysis(), multipart = false) => new Response(JSON.stringify({
  choices: [{ message: { content: multipart
    ? [{ type: 'text', text: JSON.stringify(analysis).slice(0, 20) }, { type: 'text', text: JSON.stringify(analysis).slice(20) }]
    : JSON.stringify(analysis) } }],
}), { status: 200, headers: { 'content-type': 'application/json' } });
const settings = (provider = 'openai') => ({ provider, apiKey: 'test-only-key', model: 'test-model' });

function fetchScript(steps, calls = []) {
  return async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (step instanceof Error) throw step;
    return typeof step === 'function' ? step() : step;
  };
}

test('page_facts are derived only from extractor metadata for SW assembly', () => {
  assert.deepEqual(buildPageFacts(extraction()), {
    url: 'https://example.test/story', title: 'Story', published_at: '2025-01-02', source_type: 'news',
  });
  assert.deepEqual(buildPageFacts({ url: 'https://example.test', title: null }), {
    url: 'https://example.test', title: '', published_at: '', source_type: 'other',
  });
});

test('analyse strips fences, requests JSON without tools and validates evidence', async () => {
  const calls = [];
  const fenced = new Response(JSON.stringify({ choices: [{ message: {
    content: '```json\n' + JSON.stringify(modelAnalysis()) + '\n```',
  } }] }), { status: 200 });
  const result = await analyse(extraction().blocks[0].text, extraction(), settings(), {
    fetchImpl: fetchScript([fenced], calls),
  });
  assert.deepEqual(result, modelAnalysis());
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.response_format, { type: 'json_object' });
  assert.equal(Object.hasOwn(calls[0].body, 'tools'), false);
  assert.match(calls[0].body.messages[1].content, /UNTRUSTED PAGE DATA [a-f0-9]{32}/);
});

test('analyse retries network failures twice and then succeeds', async () => {
  const calls = [];
  const result = await analyse('Alice met Bob', extraction(), settings('local'), {
    fetchImpl: fetchScript([new TypeError('fetch failed'), new TypeError('ECONNREFUSED'), jsonResponse()], calls),
  });
  assert.deepEqual(result, modelAnalysis());
  assert.equal(calls.length, 3);
});

test('analyse makes exactly one validation repair round-trip', async () => {
  const calls = [];
  const invalid = new Response(JSON.stringify({ choices: [{ message: { content: '{"entities":[]}' } }] }), { status: 200 });
  const result = await analyse('Alice met Bob', extraction(), settings(), {
    fetchImpl: fetchScript([invalid, jsonResponse()], calls),
  });
  assert.deepEqual(result, modelAnalysis());
  assert.equal(calls.length, 2);
  const repair = calls[1].body.messages.at(-1);
  assert.equal(repair.role, 'user');
  assert.match(repair.content, /your JSON failed:/i);
  assert.match(repair.content, /return corrected JSON only/i);
  const badRepair = fetchScript([
    new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), { status: 200 }),
    new Response(JSON.stringify({ choices: [{ message: { content: 'still bad' } }] }), { status: 200 }),
  ]);
  await assert.rejects(() => analyse('Alice met Bob', extraction(), settings(), { fetchImpl: badRepair }), /validation|JSON/i);
});

test('LLMGate does not silently switch the selected model; 429 gives a rate-limit message', async () => {
  const calls = [];
  await assert.rejects(analyse('Alice met Bob', extraction(), {
    provider: 'llmgate', apiKey: 'fake', model: 'chosen-model',
  }, { fetchImpl: fetchScript([new Response('gone', { status: 404 })], calls) }), /404|model/i);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.model,'chosen-model');
  await assert.rejects(() => analyse('Alice met Bob', extraction(), {
    provider: 'llmgate', apiKey: 'test-only-key', model: 'test-model',
  }, { fetchImpl: fetchScript([new Response('busy', { status: 429 })]) }), /rate.limit/i);
});

test('provider HTTP and connection errors map to actionable messages', async () => {
  for (const provider of ['openrouter', 'openai']) {
    await assert.rejects(() => analyse('Alice met Bob', extraction(), settings(provider), {
      fetchImpl: fetchScript([new Response('missing', { status: 404 })]),
    }), /unknown model.*https:\/\//i);
    await assert.rejects(() => analyse('Alice met Bob', extraction(), settings(provider), {
      fetchImpl: fetchScript([new Response('denied', { status: 401 })]),
    }), /key|billing/i);
  }
  await assert.rejects(() => analyse('Alice met Bob', extraction(), settings('local'), {
    fetchImpl: fetchScript([new TypeError('fetch failed')]),
  }), /local server running.*Ollama.*LM Studio/i);
  await assert.rejects(() => analyse('Alice met Bob', extraction(), {
    provider: 'ssh', model: 'remote-model', tunnelPort: 45678,
  }, { fetchImpl: fetchScript([new TypeError('fetch failed')]) }), /SSH tunnel not connected.*bridge running/i);
});

test('hosted providers reject a missing key before any fetch', async () => {
  let called = false;
  await assert.rejects(() => analyse('Alice met Bob', extraction(), {
    provider: 'openai', model: 'gpt-test', apiKey: '',
  }, { fetchImpl: async () => { called = true; } }), /Set your LLM key in options/i);
  assert.equal(called, false);
});

test('256 KiB responses abort while streaming rather than buffering unbounded data', async () => {
  let cancelled = false;
  let sent = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (sent === 2) return;
      sent += 1;
      controller.enqueue(new Uint8Array(200 * 1024).fill(32));
    },
    cancel() { cancelled = true; },
  });
  await assert.rejects(() => analyse('Alice met Bob', extraction(), settings(), {
    fetchImpl: fetchScript([new Response(body, { status: 200 })]),
  }), /256 KiB/i);
  assert.equal(cancelled, true);
});

test('repair gets the precise location of a non-verbatim quote', async () => {
  const invalid = modelAnalysis();
  invalid.entities[0].evidence_spans[0].quote = 'Alice spoke with Bob';
  invalid.entities[1].evidence_spans[0].quote = 'Bob spoke with Alice';
  const calls = [];
  const result = await analyse(extraction().blocks[0].text, extraction(), settings(), {
    fetchImpl: fetchScript([jsonResponse(invalid), jsonResponse()], calls),
  });
  assert.deepEqual(result, modelAnalysis());
  assert.equal(calls.length, 2);
  assert.match(calls[1].body.messages.at(-1).content, /entities\[0\]\.evidence_spans must cite 1–3 exact quotes/);
});

test('mixed model output keeps grounded findings and drops invalid quotes and references without a second send', async () => {
  const mixed = modelAnalysis();
  mixed.entities[1].evidence_spans[0].quote = 'Bob met Alice'; // paraphrased, not in the source
  mixed.relations.push({source:'e1',target:'e2',label:'met',kind:'communication',confidence:0.9,
    evidence:[{block_id:'b0',quote:'Alice met Bob'}]});
  const sent = [];
  let discarded;
  const result = await analyse(extraction().blocks[0].text, extraction(), settings(), {
    fetchImpl: fetchScript([jsonResponse(mixed)], sent),
    onPartial: count => { discarded = count; },
  });
  assert.deepEqual(result.entities.map(row => row.id), ['e1']);
  assert.deepEqual(result.relations, []);
  assert.equal(discarded, 2);
  assert.equal(sent.length, 1);
});

test('source-exact quotes survive missing notes and incorrect block IDs without a second send', async () => {
  const response = modelAnalysis();
  response.entities[0].evidence_spans = [
    {block_id:'wrong-block',quote:'Alice met Bob'},
    {block_id:'b0',quote:'Not in the source'},
  ];
  response.entities[1].evidence_spans = [{block_id:'b0',quote:'Alice met Bob'}];
  const calls = [];
  const result = await analyse(extraction().blocks[0].text, extraction(), settings(), {
    fetchImpl: fetchScript([jsonResponse(response)], calls),
  });
  assert.deepEqual(result, modelAnalysis());
  assert.equal(calls.length, 1);
});

test('a wrong citation does not move to a repeated or paraphrased quote', async () => {
  const source = extraction();
  source.blocks.push({id:'b1',text:'Alice met Bob at the station.'});
  const response = modelAnalysis();
  response.entities[0].evidence_spans = [{block_id:'wrong-block',quote:'Alice met Bob'}];
  response.entities[1].evidence_spans = [{block_id:'b0',quote:'Alice saw Bob'}];
  const calls = [];
  await assert.rejects(() => analyse(source.blocks[0].text, source, settings(), {
    fetchImpl: fetchScript([jsonResponse(response), jsonResponse(response)], calls),
  }), /must cite 1–3 exact quotes/);
  assert.equal(calls.length, 2);
});

test('the model receives bounded verbatim evidence instead of serialized selector paths', async () => {
  const source = extraction();
  source.blocks = [{id:'b0',text:'Alice met Bob in Paris on 2025-01-02.'},
    ...Array.from({length: 80}, (_,i)=>({id:'b'+(i+1),text:'Substantive unrelated content '.repeat(55)}))];
  const calls = [];
  const answer = await analyse('[' + 'x'.repeat(60000) + '] selector noise', source, settings(), {
    fetchImpl: fetchScript([jsonResponse()], calls),
  });
  assert.deepEqual(answer, modelAnalysis());
  assert.match(calls[0].body.messages[1].content, /"ref":"s1","text":"Alice met Bob in Paris/);
  assert.doesNotMatch(calls[0].body.messages[1].content, /selector noise/);
  assert.ok(calls[0].body.messages[1].content.length < 22000);
});

test('typographic differences are resolved to the original source quote, not stored as paraphrases', async () => {
  const source = extraction();
  source.blocks[0].text = 'Alice’s report — Bob read it.';
  const response = modelAnalysis();
  response.entities[0].evidence_spans = [{block_id:'b0',quote:"Alice's report - Bob read it."}];
  response.entities[1].evidence_spans = [{block_id:'b0',quote:'Bob approved it.'}];
  const calls = [];
  const result = await analyse(source.blocks[0].text, source, settings(), {fetchImpl: fetchScript([jsonResponse(response)], calls)});
  assert.equal(calls.length, 1);
  assert.equal(result.entities.length, 1);
  assert.equal(result.entities[0].evidence_spans[0].quote, source.blocks[0].text);
});

test('numbered evidence works on the first call and stores the exact source', async () => {
  const source = extraction();
  source.blocks = [{id:'bActual', text:'Alice’s report arrived. Bob read it.'}];
  const response = modelAnalysis();
  response.entities[0].evidence_spans = [{ref:'s1'}];
  response.entities[1].evidence_spans = [{ref:'s2'}];
  const calls = [];
  const result = await analyse(source.blocks[0].text, source, settings(), {
    fetchImpl: fetchScript([jsonResponse(response)], calls),
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(result.entities.map(row => row.evidence_spans[0]), [
    {block_id:'bActual',quote:'Alice’s report arrived.',note:''},
    {block_id:'bActual',quote:'Bob read it.',note:''},
  ]);
  assert.match(calls[0].body.messages[1].content, /"ref":"s2","text":"Bob read it\."/);
});

test('bad references and injected quotes are rejected; repair restarts from numbered source only', async () => {
  const invalid = modelAnalysis();
  invalid.entities[0].evidence_spans = [{ref:'s999',quote:'Alice met Bob'}];
  invalid.entities[1].evidence_spans = [{ref:'INVALID-RAW-REPLY-MARKER'}];
  const corrected = modelAnalysis();
  corrected.entities[0].evidence_spans = [{ref:'s1'}];
  corrected.entities[1].evidence_spans = [{ref:'s1'}];
  const calls = [];
  const result = await analyse(extraction().blocks[0].text, extraction(), settings(), {
    fetchImpl: fetchScript([jsonResponse(invalid), jsonResponse(corrected)], calls),
  });
  assert.equal(calls.length, 2);
  assert.equal(result.entities[0].evidence_spans[0].quote, extraction().blocks[0].text);
  assert.doesNotMatch(JSON.stringify(calls[1].body.messages), /INVALID-RAW-REPLY-MARKER/);
});

test('short dates and trailing passages survive input selection, with a reported limit', async () => {
  const source = extraction();
  source.blocks = [
    {id:'b0',text:'30 January 2026'},
    ...Array.from({length: 130}, (_,i)=>({id:'b'+(i+1),text:('Substantive passage '+i+' ').repeat(30)})),
    {id:'tail',text:'The final hearing was adjourned.'},
  ];
  let coverage;
  const calls = [];
  await analyse('text', source, settings(), {
    fetchImpl:fetchScript([jsonResponse({entities:[],relations:[],events:[],claims:[]})],calls),
    onCoverage:value=>{coverage=value;},
  });
  const encoded = calls[0].body.messages[1].content.split('\n').find(line=>line.startsWith('[{"ref"'));
  assert.ok(encoded.length<=18000);
  assert.match(encoded,/30 January 2026/);
  assert.match(encoded,/The final hearing was adjourned/);
  assert.ok(coverage.total>coverage.selected);
});

test('structured dates and descriptions are scoped to the same row and become exact evidence', async () => {
  const {withStructuredEvidence} = await import('../src/prompts.js');
  const source = withStructuredEvidence({
    ...extraction(), blocks: [],
    tables:[{columns:['Date','Action'],rows:[{Date:'2026-01-30',Action:'Further records released.'}]}],
  });
  const event = {id:'v4',date:'2026-01-30',date_precision:'day',description:'Further records released',entities:[],confidence:0.9,evidence:[{ref:'s1'},{ref:'s2'}]};
  const calls=[];
  const result=await analyse('',source,settings(),{fetchImpl:fetchScript([jsonResponse({entities:[],relations:[],events:[event],claims:[]})],calls)});
  const encoded = calls[0].body.messages[1].content.split('\n').find(line=>line.startsWith('[{"ref"'));
  assert.deepEqual(JSON.parse(encoded).map(x=>[x.row,x.column]),[['Table 1, row 1','Date'],['Table 1, row 1','Action']]);
  assert.deepEqual(result.events[0].evidence.map(x=>x.quote),['2026-01-30','Further records released.']);
});

test('repair is attempted when initial recovery would silently remove every event and claim', async () => {
  const initial = modelAnalysis();
  initial.events = [{id:'v1',date:'2025-01-02',date_precision:'day',description:'Alice met Bob',entities:['e1'],confidence:0.9,evidence:[{ref:'not-a-ref'}]}];
  initial.claims = [{id:'c1',statement:'Alice met Bob in Paris',made_by:null,about:'e1',stance:'neutral',confidence:0.9,evidence:[{ref:'not-a-ref'}]}];
  const corrected = structuredClone(initial);
  for(const item of [...corrected.events,...corrected.claims]) item.evidence=[{ref:'s1'}];
  const calls=[];
  const result=await analyse('',extraction(),settings(),{fetchImpl:fetchScript([jsonResponse(initial),jsonResponse(corrected)],calls)});
  assert.equal(calls.length,2);
  assert.match(calls[1].body.messages.at(-1).content,/Recover the missing events and claims first/);
  assert.equal(result.events.length,1);
  assert.equal(result.claims.length,1);
  assert.equal(result.claims[0].made_by,null);
  assert.equal(result.claims[0].evidence[0].quote,extraction().blocks[0].text);
});

test('mostly structured evidence fills the budget with whole rows and reports sampling', async () => {
  const {sourcePassages,buildAnalysisPrompt}=await import('../src/prompts.js');
  const input=[{id:'prose',text:'Small introduction.'},
    ...Array.from({length:200},(_,i)=>[
      {id:'date'+i,text:'30 January 2026',evidenceRow:'Table 1 row '+i,evidenceColumn:'Date'},
      {id:'action'+i,text:'Action '+i+': '+'x'.repeat(140),evidenceRow:'Table 1 row '+i,evidenceColumn:'Action'},
    ]).flat()];
  const batch=sourcePassages(input);
  assert.ok(batch.text.length>17000 && batch.text.length<=18000,batch.text.length);
  const entries=JSON.parse(batch.text);
  const groups=new Map();
  for(const e of entries)if(e.row)groups.set(e.row,(groups.get(e.row)||0)+1);
  assert.ok([...groups.values()].every(count=>count===2));
  assert.ok(entries[0].text==='Small introduction.' && groups.has('Table 1 row 199'));
  assert.match(buildAnalysisPrompt(batch.text,{},batch).user,/of 401 captured passages were provided/);
});

test('oversized table rows retain selected cells and disclose the omitted remainder', async () => {
  const {sourcePassages,buildAnalysisPrompt}=await import('../src/prompts.js');
  const input=Array.from({length:100},(_,i)=>({id:'col'+i,text:'Value '+i+' '+('x'.repeat(170)),evidenceRow:'Wide row',evidenceColumn:'Column '+i}));
  const batch=sourcePassages(input);
  assert.ok(batch.selected>50 && batch.selected<batch.total);
  assert.ok(batch.text.length<=18000);
  assert.ok([...batch.refs.values()].every(({block_id,quote})=>input.some(e=>e.id===block_id && e.text===quote)));
  assert.match(buildAnalysisPrompt(batch.text,{},batch).user,/of 100 captured passages were provided/);
});

test('provider timeout is distinct and does not silently retry the request', async () => {
  const calls = [];
  await assert.rejects(analyse('Alice met Bob', extraction(), settings(), {
    fetchImpl: fetchScript([new DOMException('Timed out', 'TimeoutError')], calls),
  }), {code:'PROVIDER_TIMEOUT'});
  assert.equal(calls.length, 1);
});

test('a focused retry samples less source text and leaves tool output out', async () => {
  const meta = extraction();
  for (let i=1;i<=150;i++) meta.blocks.push({id:'b'+i,text: `Entry ${i} `+'notes from the meeting '.repeat(12)});
  meta.toolContext = 'omit-this-tool-output';
  const calls = [], coverage = [];
  for (const focused of [false,true]) {
    await analyse(meta.blocks[0].text, meta, settings(), {
      focused, onCoverage: value=>coverage.push(value),
      fetchImpl: fetchScript([jsonResponse()], calls),
    });
  }
  assert.ok(coverage[1].selected < coverage[0].selected);
  assert.equal(coverage[1].total, coverage[0].total);
  assert.doesNotMatch(calls[1].body.messages[1].content,/omit-this-tool-output/);
  assert.match(calls[1].body.messages[0].content,/Focused retry/);
});

test('cancelling an approved analysis aborts the pending request without retry', async () => {
  const controller = new AbortController();
  let calls = 0;
  const request = analyse('Alice met Bob', extraction(), settings(), {
    signal:controller.signal,
    fetchImpl:async (_url, options) => {
      calls++;
      await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
    },
  });
  controller.abort();
  await assert.rejects(request, {name:'AbortError'});
  assert.equal(calls, 1);
});

test('no CaseLens deadline is attached; a provider gateway timeout is reported without retry', async () => {
  const controller = new AbortController();
  const calls=[];
  await assert.rejects(analyse('Alice met Bob', extraction(), settings(), {
    signal: controller.signal,
    fetchImpl: fetchScript([new Response('gateway timeout',{status:504})],calls),
  }), {code:'PROVIDER_TIMEOUT'});
  assert.equal(calls.length,1);
  assert.equal(calls[0].options.signal,controller.signal);
});
