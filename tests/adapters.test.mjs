import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { toEntityGraph, toTimeline, toClaimMatrix, toCoMentions } from '../src/adapters.js';
import { validateAnalysis } from '../src/schema.js';

const analysis = JSON.parse(await readFile(new URL('./fixtures/analysis.json', import.meta.url), 'utf8'));
const extraction = JSON.parse(await readFile(new URL('./fixtures/blockmap.json', import.meta.url), 'utf8'));

test('demo fixture is schema-valid and all evidence quotes match extraction blocks', () => {
  assert.equal(validateAnalysis(analysis, extraction), true);
});

test('entity graph preserves typed mention-sized nodes and evidenced relations', () => {
  const graph = toEntityGraph(analysis);
  assert.equal(graph.nodes.length, 4);
  assert.deepEqual(graph.nodes[0], {
    id: 'e1', name: 'Alice <img src=x>', type: 'person', mentions: 5, confidence: 0.9,
    evidence: analysis.entities[0].evidence_spans,
  });
  assert.deepEqual(graph.links[0], {
    source: 'e1', target: 'e2', label: 'met', kind: 'communication', confidence: 0.8,
    evidence: analysis.relations[0].evidence,
  });
  assert.equal(graph.nodes.find((node) => node.id === 'e3').type, 'org');
});

test('timeline sorts chronologically, precision day before month before year, unknown last', () => {
  const events = toTimeline(analysis);
  assert.deepEqual(events.map((event) => event.id), [
    'v-same-day', 'v-month', 'v-same-month', 'v-year', 'v-same-year',
    'v-day', 'v-unknown',
  ]);
  assert.deepEqual(events[0], {
    id: 'v-same-day', date: '2025-01-01', precision: 'day', description: 'New Year contact',
    entities: ['e1'], confidence: 0.6, evidence: analysis.events[6].evidence,
  });
  assert.equal(analysis.events[0].id, 'v-unknown', 'adapter does not mutate validated input');
});

test('claim matrix uses makers and subjects as rows and subject names as topics', () => {
  const matrix = toClaimMatrix(analysis);
  assert.deepEqual(matrix.rows, [
    { id: 'e1', name: 'Alice <img src=x>' }, { id: 'e2', name: 'Bob' }, { id: 'e3', name: 'Acme' },
  ]);
  assert.deepEqual(matrix.columns, [{ id: 'e3', name: 'Acme' }, { id: 'e1', name: 'Alice <img src=x>' }]);
  assert.deepEqual(matrix.cells.map(({ rowId, columnId, stance, claimId }) => ({ rowId, columnId, stance, claimId })), [
    { rowId: 'e1', columnId: 'e3', stance: 'allege', claimId: 'c1' },
    { rowId: 'e2', columnId: 'e3', stance: 'support', claimId: 'c2' },
    { rowId: 'e3', columnId: 'e1', stance: 'contradict', claimId: 'c3' },
  ]);
  assert.equal(matrix.cells[0].statement, analysis.claims[0].statement);
  assert.deepEqual(matrix.cells[0].evidence, analysis.claims[0].evidence);
});

test('co-mentions count unique entity pairs sharing mapped evidence blocks', () => {
  const heat = toCoMentions(analysis, extraction);
  assert.deepEqual(heat.entities.map((entity) => entity.id), ['e1', 'e2', 'e3', 'e4']);
  const pair = (a, b) => heat.cells.find((cell) => cell.source === a && cell.target === b);
  assert.equal(pair('e1', 'e2').count, 1);
  assert.equal(pair('e1', 'e3').count, 1);
  assert.equal(pair('e2', 'e3').count, 1);
  assert.equal(pair('e1', 'e4'), undefined);
  assert.deepEqual(pair('e1', 'e2').blockIds, ['b0']);
  assert.equal(pair('e1', 'e2').evidence[0].quote, 'Alice met Bob');
  assert.equal(pair('e1', 'e2').evidence[0].text, extraction.blocks[0].text);
  assert.equal(toCoMentions(analysis, { blocks: [{ id: 'other', text: 'unmatched' }] }).cells.length, 0);
});

test('co-mention pair keys remain distinct for opaque ids containing delimiters', () => {
  const anchor = (block_id, quote) => ({ block_id, quote, note: '' });
  const entity = (id, block_id, quote) => ({
    id, name: id, type: 'other', aliases: [], confidence: 1, mentions: 1,
    evidence_spans: [anchor(block_id, quote)],
  });
  const opaque = {
    entities: [
      entity('a', 'b0', 'Alice met Bob'), entity('b\0c', 'b0', 'Alice met Bob'),
      entity('a\0b', 'b1', 'Alice joined Acme'), entity('c', 'b1', 'Alice joined Acme'),
    ],
  };
  const heat = toCoMentions(opaque, extraction);
  assert.equal(heat.cells.length, 2);
  assert.deepEqual(heat.cells.map((cell) => cell.count), [1, 1]);
});
