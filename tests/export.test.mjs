import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import { createChartView } from '../panel/view.js';

// LinkeDOM supplies DOM nodes but not the browser's XMLSerializer constructor.
const XMLSerializer = class { serializeToString(node) { return node.toString(); } };

const analysis = JSON.parse(await readFile(new URL('./fixtures/analysis.json', import.meta.url), 'utf8'));
const extraction = JSON.parse(await readFile(new URL('./fixtures/blockmap.json', import.meta.url), 'utf8'));
const EXPORT_WARNING = /unencrypted.*Clear case/i;

function setup(caseRecord, analysisValue = analysis, extractionValue = extraction) {
  const { document, window } = parseHTML('<!doctype html><html><body>'
    + '<select id="case-selector"><option value="case-1" selected>Case</option></select>'
    + '<div id="chart"></div></body></html>');
  const container = document.querySelector('#chart');
  const blobs = new Map();
  const files = [];
  const urls = {
    createObjectURL(blob) {
      const url = `blob:test/${blobs.size}`;
      blobs.set(url, blob);
      return url;
    },
    revokeObjectURL(url) { blobs.delete(url); },
  };
  const downloads = {
    async download(options) {
      const blob = blobs.get(options.url);
      assert.ok(blob, 'download uses a live object URL');
      files.push({ filename: options.filename, text: await blob.text(), type: blob.type });
      return files.length;
    },
  };
  const view = createChartView(container, {
    chrome: { downloads },
    getCase: async (id) => {
      assert.equal(id, 'case-1');
      return structuredClone(caseRecord);
    },
    now: () => new Date('2026-12-05T12:00:00Z'),
    URL: urls,
    XMLSerializer,
  });
  Object.assign(caseRecord, structuredClone(analysisValue));
  caseRecord.analyses ||= [];
  view.setCase(caseRecord, extractionValue);
  return { view, files, container, document, window };
}

test('export downloads the exact case store as JSON with a safe dated filename and warning', async (t) => {
  const caseRecord = {
    id: 'case-1', name: '../Acme / ..\\<script>', createdAt: '2026-01-01', updatedAt: '2026-12-05',
    entities: analysis.entities, relations: analysis.relations, events: analysis.events,
    claims: analysis.claims, analyses: [{ addedAt: '2026-12-05' }], warnings: [],
  };
  const { view, files, container } = setup(caseRecord);
  t.after(view.destroy);
  view.selectTab('raw');
  assert.equal(container.querySelector('button.export-case').textContent, 'Export case');
  assert.match(container.querySelector('.export-warning').textContent, EXPORT_WARNING);
  await view.exportCase();
  assert.equal(files.length, 1);
  assert.equal(files[0].filename, 'case-acme-script-2026-12-05.json');
  assert.equal(files[0].type, 'application/json');
  assert.deepEqual(JSON.parse(files[0].text), caseRecord);
});

test('graph and timeline exports are openable static SVG without handlers or external references', async (t) => {
  for (const [tab, extension] of [['entities', 'svg'], ['timeline', 'svg']]) {
    const caseRecord = { id: 'case-1', name: 'Static chart', entities: [], relations: [], events: [], claims: [] };
    const { view, files, container, document } = setup(caseRecord);
    t.after(view.destroy);
    view.selectTab(tab);
    const svg = container.querySelector('svg');
    svg.setAttribute('onload', 'alert(1)');
    const script = document.createElementNS('http://www.w3.org/2000/svg', 'script');
    script.textContent = 'alert(1)';
    const foreign = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
    const image = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    image.setAttribute('href', 'https://evil.test/tracker');
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('fill', 'url(https://evil.test/fill)');
    const hostileText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    hostileText.textContent = '<img src=x>';
    svg.append(script, foreign, image, rect, hostileText);
    await view.exportCase();
    assert.equal(files.length, 2);
    const file = files[1];
    assert.equal(file.filename, `case-static-chart-2026-12-05-${tab}.${extension}`);
    assert.equal(file.type, 'image/svg+xml');
    assert.match(file.text, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.match(file.text, EXPORT_WARNING);
    assert.doesNotMatch(file.text, /<script|<foreignObject|<image|onload\s*=|evil\.test|url\s*\(/i);
    assert.match(file.text, /&lt;img src=x&gt;/);
    const parsed = parseHTML(file.text);
    assert.ok(parsed.document.querySelector('svg'));
    assert.equal(parsed.document.querySelectorAll('script, foreignObject, image').length, 0);
  }
});

test('matrix and heatmap HTML exports escape every hostile text value and open without active content', async (t) => {
  const hostile = structuredClone(analysis);
  hostile.claims[0].evidence[0].quote = 'Bob <script>alert("quote")</script> & \'Acme\'';
  hostile.entities[0].evidence_spans[0].quote = 'Alice <svg/onload=alert(1)> & Bob';
  for (const [tab, tableClass] of [['claims', 'claim-matrix'], ['correlations', 'heatmap-grid']]) {
    const caseRecord = { id: 'case-1', name: 'HTML chart', entities: [], relations: [], events: [], claims: [] };
    const { view, files } = setup(caseRecord, hostile);
    t.after(view.destroy);
    view.selectTab(tab);
    await view.exportCase();
    assert.equal(files.length, 2);
    const file = files[1];
    assert.equal(file.filename, `case-html-chart-2026-12-05-${tab}.html`);
    assert.equal(file.type, 'text/html');
    assert.match(file.text, /^<!doctype html>/i);
    assert.match(file.text, EXPORT_WARNING);
    assert.match(file.text, /Alice &lt;img src=x&gt;/);
    assert.doesNotMatch(file.text, /<script|<img|<[a-z][^>]*onload|javascript:/i);
    const parsed = parseHTML(file.text);
    const table = parsed.document.querySelector(`table.${tableClass}`);
    assert.ok(table);
    assert.match(table.textContent, /Alice <img src=x>/);
    assert.equal(parsed.document.querySelectorAll('script, img, foreignObject').length, 0);
    if (tab === 'claims') {
      assert.match(file.text, /Alice says Bob &lt;script&gt;alert\(1\)&lt;\/script&gt; paid Acme/);
      assert.match(file.text, /Bob &lt;script&gt;alert\("quote"\)&lt;\/script&gt; &amp; 'Acme'/);
      assert.match(parsed.document.body.textContent, /Bob <script>alert\("quote"\)<\/script> & 'Acme'/);
    } else {
      assert.match(file.text, /Alice &lt;svg\/onload=alert\(1\)&gt; &amp; Bob/);
      assert.match(parsed.document.body.textContent, /Alice <svg\/onload=alert\(1\)> & Bob/);
    }
  }
});
