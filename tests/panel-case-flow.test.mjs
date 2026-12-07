import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaseFlow } from '../panel/case-flow.js';
import { parseHTML } from 'linkedom';
import { createChartView } from '../panel/view.js';

function storage() {
  const data = {};
  return { async get(key) { return structuredClone({[key]:data[key]}); }, async set(values) { Object.assign(data,structuredClone(values)); } };
}
function result(name, url) {
  return { analysis: {entities:[{id:'e1',name,type:'person',aliases:[],mentions:1,confidence:0.8,evidence_spans:[{block_id:'b0',quote:name,note:''}]}],relations:[],events:[],claims:[]}, extraction:{url,title:name,text:name,blocks:[{id:'b0',text:name+' private raw tail',sourceUrl:url}]} };
}

test('live panel Analyse persists successive pages, switch/new/clear update the displayed source', async () => {
  const {readFile} = await import('node:fs/promises');
  const {document,window}=parseHTML(await readFile(new URL('../panel/index.html',import.meta.url),'utf8'));
  const local=storage(); let page=0;
  const originalFetch=globalThis.fetch;
  let providerResult;
  globalThis.document=document;
  globalThis.chrome={storage:{local:{...local,get:async key=>Array.isArray(key)&&key.includes('model')?{provider:'local',model:'synthetic'}:local.get(key)}},runtime:{id:'test',onMessage:{addListener(){}},async sendMessage(message){
    if(message.type==='PREPARE_ANALYSIS') return {ok:true,result:{id:'approval',provider:'local',model:'synthetic',host:'127.0.0.1:11434'}};
    if(message.type==='CLAIM_ANALYSIS') {
      providerResult=result(page++ ? 'ALICE':'Alice',`https://a.test/${page}`);
      return {ok:true,result:{extraction:providerResult.extraction,settings:{provider:'local',model:'synthetic'}}};
    }
    return {ok:true};
  }}};
  globalThis.fetch=async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(providerResult.analysis)}}]}));
  try {
    await import('../panel/panel.js?case-flow-test');
    const wait=async(predicate)=>{for(let n=0;n<100;n++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}throw new Error('panel did not settle');};
    for(let n=0;n<2;n++) { document.querySelector('#analyse-button').click(); await wait(()=>!document.querySelector('#analyse-button').disabled); }
    document.querySelector('[data-tab="raw"]').click();
    const shown=JSON.parse(document.querySelector('.raw-json').textContent);
    assert.equal(shown.analyses.length,2);
    assert.equal(shown.entities.length,1);
    document.querySelector('#case-name').value='Other'; document.querySelector('#new-case').click();
    await wait(()=>document.querySelector('.data-provenance').textContent.includes('Other'));
    assert.equal(JSON.parse(document.querySelector('.raw-json').textContent).entities.length,0);
    const selector=document.querySelector('#case-selector');
    const options=[...selector.querySelectorAll('option')];
    const first=options.find(o=>o.textContent==='Untitled case');
    for(const option of options) { if(option===first) option.setAttribute('selected',''); else option.removeAttribute('selected'); }
    selector.dispatchEvent(new window.Event('change'));
    await wait(()=>document.querySelector('#status').textContent==='Stored case loaded.');
    assert.equal(JSON.parse(document.querySelector('.raw-json').textContent).analyses.length,2);
    for(const option of selector.querySelectorAll('option')) { if(option.textContent==='Other') option.setAttribute('selected',''); else option.removeAttribute('selected'); }
    selector.dispatchEvent(new window.Event('change'));
    await wait(()=>document.querySelector('.data-provenance').textContent.includes('Other'));
    document.querySelector('#clear-case').click();
    await wait(()=>document.querySelector('#status').textContent.includes('Case cleared'));
    assert.equal(JSON.parse(document.querySelector('.raw-json').textContent).analyses.length,2);
  } finally {delete globalThis.document;delete globalThis.chrome;globalThis.fetch=originalFetch;}
});

test('new case starts empty, switching loads evidence, clear deletes only the active case', async () => {
  const local = storage(); let shown;
  const flow = createCaseFlow({storage:local,render:r=>shown=r});
  await flow.init(); await flow.accept(result('Alice','https://a.test'));
  const first = flow.activeId;
  await flow.newCase('Second');
  assert.equal(shown.entities.length,0);
  await flow.accept(result('Bob','https://b.test'));
  await flow.select(first);
  assert.equal(shown.entities[0].name,'Alice');
  await flow.clear();
  assert.equal(shown.name,'Second');
  assert.equal(shown.entities[0].name,'Bob');
  assert.equal((await flow.list()).length,1);
});

test('export uses the rendered merged snapshot, not a different selector or newer storage value; demo cannot export a real case', async () => {
  const {document} = parseHTML('<div id="chart"></div><select id="case-selector"><option value="other" selected>Other</option></select>');
  const files=[]; let blob;
  const view=createChartView(document.querySelector('#chart'),{URL:{createObjectURL:b=>(blob=b,'blob:test'),revokeObjectURL(){}},chrome:{downloads:{async download(){files.push(await blob.text());}}}});
  const flow=createCaseFlow({storage:storage(),render:(r,b)=>view.setCase(r,b)});
  await flow.init(); await flow.accept(result('Alice','https://a.test'));
  await flow.accept(result('ALICE','https://b.test'));
  view.selectTab('raw');
  const displayed=JSON.parse(document.querySelector('.raw-json').textContent);
  await view.exportRawCase();
  assert.deepEqual(JSON.parse(files[0]),displayed);
  assert.equal(displayed.analyses.length,2);
  view.setAnalysis(result('Demo','https://demo.test').analysis,null,{demo:true});
  await view.exportRawCase();
  assert.equal(files.length,1);
  assert.match(document.querySelector('.export-status').textContent,/real case|live case/i);
  view.destroy();
});

test('same local block id on different pages does not invent cross-page co-mentions', async () => {
  const {toCoMentions}=await import('../src/adapters.js'); let shown,blocks;
  const flow=createCaseFlow({storage:storage(),render:(r,b)=>{shown=r;blocks=b;}});
  await flow.init(); await flow.accept(result('Alice','https://a.test'));
  await flow.accept(result('Bob','https://b.test'));
  assert.equal(shown.entities.length,2);
  assert.equal(toCoMentions(shown,blocks).cells.length,0);
  await flow.clear();
  assert.equal(shown.name,'Untitled case'); assert.equal(shown.analyses.length,0);
});

test('invalid analysis leaves the stored and rendered case unchanged', async () => {
  let shown; const flow=createCaseFlow({storage:storage(),render:r=>shown=r});
  await flow.init(); const before=structuredClone(shown);
  const bad=result('Alice','https://a.test'); bad.analysis.entities[0].confidence=5;
  await assert.rejects(flow.accept(bad),/Invalid analysis/);
  assert.deepEqual(shown,before);
});

test('two pages in the live case flow merge entities before rendering and survive reload', async () => {
  const local = storage(); const renders = [];
  const flow = createCaseFlow({storage:local,render:record=>renders.push(record)});
  await flow.init();
  await flow.accept(result('Alice','https://a.test/one'));
  await flow.accept(result('ALICE','https://a.test/two'));
  const record = renders.at(-1);
  assert.equal(record.name,'Untitled case');
  assert.equal(record.entities.length,1);
  assert.equal(record.analyses.length,2);
  assert.equal(record.entities[0].evidence_spans.length,2);
  assert.notEqual(record.entities[0].evidence_spans[0].block_id,record.entities[0].evidence_spans[1].block_id);
  assert.doesNotMatch(JSON.stringify(record),/private raw tail/);
  const reopened = createCaseFlow({storage:local,render:r=>renders.push(r)});
  await reopened.init();
  assert.deepEqual(renders.at(-1),record);
});

test('a claim with unnamed speaker and subject survives storage and is displayed without inventing entities', async () => {
  const local = storage();
  const {document} = parseHTML('<div id="chart"></div>');
  const view = createChartView(document.querySelector('#chart'));
  const flow = createCaseFlow({storage:local,render:(record,blocks)=>view.setCase(record,blocks)});
  await flow.init();
  const evidence = 'Records were withheld pending review.';
  await flow.accept({
    extraction:{url:'https://example.test',blocks:[{id:'b0',text:evidence}]},
    analysis:{entities:[],relations:[],events:[],claims:[{id:'c1',statement:evidence,made_by:null,about:null,stance:'neutral',
      confidence:0.8,evidence:[{block_id:'b0',quote:evidence}]}]},
  });
  view.selectTab('claims');
  assert.match(document.querySelector('.finding-card').textContent,/Speaker not named.*Subject not named.*Records were withheld/);
  view.destroy();
});
