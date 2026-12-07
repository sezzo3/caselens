import test from 'node:test';
import assert from 'node:assert/strict';
import { addAnalysis, createCase, createEvidenceStore, MAX_CASE_ENTITIES } from '../src/store.js';

function memoryStorage() {
  const data = Object.create(null);
  return {
    data,
    async get(key) {
      const keys = Array.isArray(key) ? key : [key];
      return Object.fromEntries(keys.filter((k) => Object.hasOwn(data, k)).map((k) => [k, structuredClone(data[k])]));
    },
    async set(values) { for (const [key, value] of Object.entries(values)) data[key] = structuredClone(value); },
  };
}
const anchor = (block_id = 'b0', quote = 'Alice met Bob') => ({ block_id, quote });
const entity = (id, name, extra = {}) => ({
  id, name, type: 'person', aliases: [], confidence: 0.8, mentions: 1,
  evidence_spans: [{ ...anchor(), note: '' }], ...extra,
});
const analysis = () => ({
  entities: [entity('e1', 'Alice', { aliases: ['A.'], mentions: 3 }), entity('e2', 'Bob')],
  relations: [{ source: 'e1', target: 'e2', label: 'met', kind: 'communication', confidence: 0.7, evidence: [anchor()] }],
  events: [{ id: 'v1', date: '2025-01-02', date_precision: 'day', description: 'Alice met Bob in Paris',
    entities: ['e1', 'e2'], confidence: 0.7, evidence: [anchor()] }],
  claims: [{ id: 'c1', statement: 'Alice met Bob', made_by: 'e1', about: 'e2', stance: 'neutral', confidence: 0.7, evidence: [anchor()] }],
});

test('createCase persists named cases through the injected storage shim', async () => {
  const storage = memoryStorage();
  const store = createEvidenceStore(storage);
  const value = await store.createCase('  Example case  ');
  assert.equal(value.name, 'Example case');
  assert.ok(value.id);
  assert.deepEqual(value.entities, []);
  assert.deepEqual((await store.listCases()).map((item) => item.id), [value.id]);
  assert.equal((await store.getCase(value.id)).name, 'Example case');
  await assert.rejects(() => store.createCase(' '), /name/i);
});

test('addAnalysis merges by case-insensitive name or alias and remaps all references', async () => {
  const store = createEvidenceStore(memoryStorage());
  const { id } = await store.createCase('Merge');
  await store.addAnalysis(id, analysis(), { url: 'https://one.test', title: 'One' });
  const next = analysis();
  next.entities = [
    entity('x1', 'A.', { aliases: ['ALICE', 'Ally'], mentions: 7,
      evidence_spans: [{ block_id: 'b9', quote: 'A. met Bob', note: 'second page' }] }),
    entity('x2', 'Bob'),
  ];
  next.relations[0] = { ...next.relations[0], source: 'x1', target: 'x2', evidence: [{ block_id: 'b9', quote: 'A. met Bob' }] };
  next.events = [
    { ...next.events[0], id: 'v9', description: 'Alice met Bob in Paris yesterday', entities: ['x1', 'x2'],
      evidence: [{ block_id: 'b9', quote: 'A. met Bob' }] },
    { ...next.events[0], id: 'v1', description: 'Bob left Paris', entities: ['x2'] },
  ];
  next.claims = [{ ...next.claims[0], made_by: 'x1', about: 'x2', evidence: [{ block_id: 'b9', quote: 'A. met Bob' }] }];
  const provenance = { url: 'https://two.test', title: 'Two', blockIds: ['b9'] };
  const saved = await store.addAnalysis(id, next, provenance);
  assert.equal(saved.entities.length, 2);
  assert.equal(saved.entities[0].id, 'e1');
  assert.equal(saved.entities[0].mentions, 7);
  assert.deepEqual(new Set(saved.entities[0].aliases), new Set(['A.', 'Ally']));
  assert.equal(saved.entities[0].evidence_spans.length, 2);
  assert.deepEqual(saved.relations.map((r) => [r.source, r.target]), [['e1', 'e2'], ['e1', 'e2']]);
  assert.equal(saved.events.length, 2);
  assert.equal(saved.events[0].id, 'v1');
  assert.deepEqual(saved.events[0].entities.sort(), ['e1', 'e2']);
  assert.equal(saved.events[0].evidence.length, 2);
  assert.equal(saved.claims.length, 2);
  assert.notEqual(saved.claims[1].id, saved.claims[0].id);
  assert.equal(saved.claims[1].analysisId,saved.analyses[1].id);
  assert.deepEqual(saved.analyses[1].pageProvenance,provenance);
  assert.ok(!Object.hasOwn(saved.claims[1],'pageProvenance'));
  assert.deepEqual([saved.claims[1].made_by, saved.claims[1].about], ['e1', 'e2']);
});

test('top-level createCase and addAnalysis accept an injected storage shim', async () => {
  const storage = memoryStorage();
  const value = await createCase('Direct', storage);
  const saved = await addAnalysis(value.id, analysis(), { url: 'https://one.test' }, storage);
  assert.equal(saved.entities.length, 2);
});

test('case entity storage warns and truncates at 500 without dangling references', async () => {
  const store = createEvidenceStore(memoryStorage());
  const { id } = await store.createCase('Bounded');
  const batch = (start, count) => ({
    entities: Array.from({ length: count }, (_, i) => entity(`e${start + i}`, `Person ${start + i}`)),
    relations: [], events: [], claims: [],
  });
  await store.addAnalysis(id, batch(0, 200), {});
  await store.addAnalysis(id, batch(200, 200), {});
  await store.addAnalysis(id, batch(400, 99), {});
  const saved = await store.addAnalysis(id, {
    ...batch(499, 2),
    relations: [{ source: 'e500', target: 'e1', label: 'knows', kind: 'other', confidence: 0.5, evidence: [anchor()] }],
  }, {});
  assert.equal(MAX_CASE_ENTITIES, 500);
  assert.equal(saved.entities.length, 500);
  assert.equal(saved.relations.length, 0);
  assert.match(saved.warnings.at(-1), /500.*truncat/i);
});

test('concurrent case writes do not erase each other', async () => {
  const storage = memoryStorage();
  const [first, second] = await Promise.all([createCase('First',storage), createCase('Second',storage)]);
  await Promise.all([addAnalysis(first.id,analysis(),{},storage), addAnalysis(second.id,analysis(),{},storage),
    addAnalysis(first.id,analysis(),{},storage)]);
  const store = createEvidenceStore(storage);
  assert.equal((await store.getCase(first.id)).analyses.length,2);
  assert.equal((await store.getCase(second.id)).analyses.length,1);
});

test('case merge keeps same-name entities of different types separate', async () => {
  const store = createEvidenceStore(memoryStorage());
  const {id} = await store.createCase('Springfield');
  for (const type of ['place','org']) {
    await store.addAnalysis(id,{entities:[entity('e1','Springfield',{type})],relations:[],events:[],claims:[]});
  }
  assert.deepEqual((await store.getCase(id)).entities.map(item=>item.type),['place','org']);
});

test('a quota rejection preserves the previously saved case',async()=>{
  const storage=memoryStorage();
  const {id}=await createCase('Keep this case',storage);
  const original=structuredClone(storage.data);
  storage.getBytesInUse=async key=>key ? 100 : 9*1024*1024;
  await assert.rejects(addAnalysis(id,analysis(),{},storage),/Existing cases were not changed/);
  assert.deepEqual(structuredClone(storage.data),original);
});
