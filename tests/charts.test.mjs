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

test('graph and timeline render at narrow width and expose verbatim evidence on hover', (t) => {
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
    hover(window, mark);
    assert.match(container.querySelector('.chart-tooltip').textContent, /Alice met Bob/);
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
  hover(window, cell);
  assert.match(container.querySelector('.chart-tooltip').textContent, /Alice met Bob in January/);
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
  assert.equal(raw.textContent, JSON.stringify(analysis, null, 2));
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
