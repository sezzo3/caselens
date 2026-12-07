import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import { toEntityGraph, toTimeline, toClaimMatrix, toCoMentions } from '../src/adapters.js';
import { render as renderGraph } from '../panel/charts/graph.js';
import { render as renderTimeline } from '../panel/charts/timeline.js';
import { render as renderMatrix } from '../panel/charts/matrix.js';
import { render as renderHeatmap } from '../panel/charts/heatmap.js';
import { createChartView } from '../panel/view.js';

const analysis = JSON.parse(await readFile(new URL('./fixtures/analysis.json', import.meta.url), 'utf8'));
const extraction = JSON.parse(await readFile(new URL('./fixtures/blockmap.json', import.meta.url), 'utf8'));

function host() {
  const { document, window } = parseHTML('<!doctype html><html><body><div id="chart"></div></body></html>');
  return { container: document.querySelector('#chart'), document, window };
}

function hover(window, element) {
  element.dispatchEvent(new window.Event('pointerenter', { bubbles: true }));
}

test('graph and timeline render at narrow width and expose verbatim evidence', (t) => {
  for (const [render, data, selector] of [
    [renderGraph, toEntityGraph(analysis), 'svg.node-layer circle'],
    [renderTimeline, toTimeline(analysis), 'svg circle.event'],
  ]) {
    const { container, window } = host();
    const cleanup = render(container, data, { width: 400, height: 300 });
    t.after(cleanup);
    assert.equal(container.querySelector('svg').getAttribute('viewBox'), '0 0 400 300');
    const mark = container.querySelector(selector);
    assert.ok(mark);
    const reader = container.querySelector('.entity-reader');
    if (reader) {
      reader.showModal = () => { reader.open = true; };
      reader.close = () => { reader.open = false; };
      mark.parentNode.dispatchEvent(new window.Event('click'));
    } else hover(window, mark);
    const evidence = (reader || container.querySelector('.chart-tooltip')).textContent;
    assert.match(evidence, /Alice met Bob/);
    assert.doesNotMatch(evidence, /Block b0/);
    assert.equal(container.querySelectorAll('script, img').length, 0, 'hostile fixture text stays text');
    cleanup();
  }
});

test('claim matrix uses stance classes and safe claim/evidence tooltips', (t) => {
  const { container, window } = host();
  const cleanup = renderMatrix(container, toClaimMatrix(analysis), { width: 400 });
  t.after(cleanup);
  const cell = container.querySelector('td.stance-allege');
  assert.ok(cell);
  assert.equal(cell.textContent, 'allege');
  hover(window, cell);
  const tooltip = container.querySelector('.chart-tooltip').textContent;
  assert.match(tooltip, /Alice says Bob <script>alert\(1\)<\/script> paid Acme/);
  assert.match(tooltip, /Bob financed Acme/);
  assert.equal(container.querySelectorAll('script').length, 0);
});

test('heatmap renders co-mention grid and shared-block evidence', (t) => {
  const { container, window } = host();
  const cleanup = renderHeatmap(container, toCoMentions(analysis, extraction), { width: 400 });
  t.after(cleanup);
  const cell = container.querySelector('[data-pair="e1:e2"]');
  assert.ok(cell);
  assert.equal(cell.textContent, '1');
  const reader = container.querySelector('.heatmap-reader');
  reader.showModal = () => { reader.open = true; };
  reader.close = () => { reader.open = false; };
  hover(window, cell);
  assert.ok(!reader.open);
  cell.querySelector('button').click();
  assert.equal(reader.open, true);
  const passages = reader.querySelector('.heatmap-reader-passages');
  assert.match(passages.textContent, /Alice met Bob in January/);
  assert.equal(passages.querySelector('blockquote').textContent.match(/Alice met Bob in January/g).length, 1);
  cell.dispatchEvent(new window.Event('pointerleave'));
  assert.equal(reader.open, true);
  reader.querySelector('.heatmap-reader-close').click();
  assert.equal(reader.open, false);
});

test('heatmap keeps exact full names in rotated headers, row labels and accessible cells', (t) => {
  const { container } = host();
  const name = 'Regional Investigation and Oversight Committee';
  t.after(renderHeatmap(container,{
    entities:[{id:'long',name},{id:'b',name:'Public Records Unit'}],
    cells:[{source:'long',target:'b',count:2,evidence:[]}],
  }));
  const column = container.querySelector('th.heatmap-column');
  assert.equal(column.querySelector('.heatmap-column-label').textContent,name);
  assert.equal(column.getAttribute('title'),name);
  assert.equal(column.getAttribute('scope'),'col');
  assert.equal(container.querySelector('th.heatmap-row-label[scope="row"]').textContent,name);
  const match = container.querySelector('[data-pair="b:long"]');
  assert.equal(match.textContent,'2');
  assert.match(match.querySelector('button').getAttribute('aria-label'),/Regional Investigation and Oversight Committee/);
  assert.equal(container.querySelector('[data-pair="b:b"]').hasAttribute('tabindex'),false);
  assert.equal(match.querySelector('button').getAttribute('aria-haspopup'), 'dialog');
  assert.equal(container.querySelector('[data-pair="b:b"] button'), null);
});

test('tab view keeps demo labelling and renders raw JSON as literal text', (t) => {
  const { container } = host();
  const view = createChartView(container);
  t.after(view.destroy);
  view.setAnalysis(analysis, extraction, { demo: true });
  assert.match(container.querySelector('.data-provenance').textContent, /DEMO DATA/i);
  assert.equal(container.querySelectorAll('svg.node-layer circle').length, 4);
  view.selectTab('raw');
  const raw = container.querySelector('pre.raw-json');
  assert.deepEqual(JSON.parse(raw.textContent), JSON.parse(JSON.stringify(analysis, (k, v) => k === 'block_id' ? undefined : v)));
  assert.doesNotMatch(raw.textContent, /block_id/);
  assert.equal(raw.querySelectorAll('script, img').length, 0);
  assert.equal(container.querySelector('[data-tab="raw"]').getAttribute('aria-selected'), 'true');
});

test('static sink audit bans HTML parsing sinks in every panel JavaScript source', async () => {
  const panel = new URL('../panel/', import.meta.url);
  async function sources(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
      if (entry.isDirectory()) files.push(...await sources(path));
      else if (entry.name.endsWith('.js')) files.push(path);
    }
    return files;
  }
  for (const file of await sources(panel)) {
    const source = await readFile(file, 'utf8');
    assert.doesNotMatch(source, /\binnerHTML\b|\binsertAdjacentHTML\b|\.html\s*\(/, file.pathname);
  }
  const html = await readFile(new URL('../panel/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src=["']https?:/i);
  assert.match(html, /type=["']module["'][^>]+src=["']panel\.js["']/);
});

test('disconnected entities and long labels stay inside a narrow entity chart', (t) => {
  const { container, window } = host();
  const name = 'Democratic National Committee with a very long overflow label';
  const data = { links: [], nodes: Array.from({ length: 14 }, (_, i) => ({
    id: 'n' + i, name: i ? 'Node ' + i : name, mentions: i * 1000,
    confidence: 0.8, type: 'org', evidence: [],
  })) };
  t.after(renderGraph(container, data, { width: 280, height: 220 }));
  const nodes = [...container.querySelectorAll('.entity-node')];
  assert.equal(nodes.length, 14);
  assert.equal(new Set(nodes.map(node => node.getAttribute('transform'))).size, 14);
  for (const node of nodes) {
    const [x, y] = node.getAttribute('transform').slice(10, -1).split(',').map(Number);
    const radius = Number(node.querySelector('circle').getAttribute('r'));
    const label = node.querySelector('text');
    const halfLabel = Array.from(label.textContent).length * 5;
    assert.ok(x - Math.max(radius, halfLabel) >= 0 && x + Math.max(radius, halfLabel) <= 280);
    assert.ok(y >= radius && y + Number(label.getAttribute('y')) < 220);
  }
  assert.match(nodes[0].querySelector('text').textContent, /…$/);
  const reader = container.querySelector('.entity-reader');
  reader.showModal = () => { reader.open = true; };
  reader.close = () => { reader.open = false; };
  nodes[0].dispatchEvent(new window.Event('click'));
  assert.equal(reader.querySelector('h3').textContent, name);
});

test('height-only resize notifications preserve the existing graph; width changes resize it once', async (t) => {
  const {container} = host();
  let callback, width = 360;
  class Observer {
    constructor(listener) { callback = listener; }
    observe() {}
    disconnect() {}
  }
  Object.defineProperty(container, 'clientWidth', {get: () => width});
  const view = createChartView(container, { ResizeObserver: Observer });
  t.after(view.destroy);
  view.setAnalysis(analysis, extraction);
  const original = container.querySelector('svg');
  callback(); callback(); callback();
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(container.querySelector('svg'), original);
  width = 305;
  callback(); callback();
  await new Promise(resolve => setTimeout(resolve, 35));
  const resized = container.querySelector('svg');
  assert.notEqual(resized, original);
  assert.match(resized.getAttribute('viewBox'), /^0 0 305 /);
  callback();
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(container.querySelector('svg'), resized);
});

test('timeline with one event and no entities shows its date, description and evidence', () => {
  const { container } = host();
  const view = createChartView(container);
  const event = {id:'v9', date:'2026-01-30', date_precision:'day', description:'Records published', entities:[],
    evidence:[{block_id:'b7',quote:'The records were published on January 30.'}]};
  view.setAnalysis({entities:[], events:[event], relations:[], claims:[]}, []);
  view.selectTab('timeline');
  const item = container.querySelector('.timeline-list .finding-card');
  assert.match(item.textContent, /2026-01-30.*Records published.*The records were published/);
  assert.equal(container.querySelectorAll('.time-axis .tick').length, 1);
  assert.equal(container.querySelector('.brush-layer'), null);
  view.setAnalysis({entities:[], events:[{...event, date:'', date_precision:'unknown'}], relations:[], claims:[]}, []);
  assert.match(container.querySelector('.timeline-list').textContent, /Date not stated/);
  assert.equal(container.querySelector('.time-axis'), null);
  view.destroy();
});

test('claims show statements and evidence without hovering over the stance matrix', () => {
  const {container} = host();
  const cleanup = renderMatrix(container, toClaimMatrix(analysis));
  assert.match(container.querySelector('.finding-list').textContent, /Alice says Bob.*paid Acme.*Bob financed Acme/);
  assert.equal(container.querySelector('.claim-overview').hasAttribute('open'), true);
  assert.ok([...container.children].indexOf(container.querySelector('.claim-overview'))< [...container.children].indexOf(container.querySelector('.finding-list')));
  const stanceColumn=container.querySelector('.stance-column');
  assert.equal(stanceColumn.querySelector('.matrix-column-label').textContent,stanceColumn.getAttribute('title'));
  assert.ok(container.querySelector('.stance-word'));
  assert.equal(container.querySelectorAll('.finding-list script').length, 0);
  cleanup();
});
