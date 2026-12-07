import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import {
  sanitizeCaseName, serializeCase, serializeSvg, serializeMatrixHtml,
  serializeHeatmapHtml, demoFixtureUrls,
} from '../panel/export.js';

const XMLSerializer = class { serializeToString(node) { return node.toString(); } };

const analysis = JSON.parse(await readFile(new URL('./fixtures/analysis.json', import.meta.url), 'utf8'));
const extraction = JSON.parse(await readFile(new URL('./fixtures/blockmap.json', import.meta.url), 'utf8'));

test('case export names contain only lowercase ASCII letters digits underscores and hyphens', () => {
  assert.equal(sanitizeCaseName('../Acme / ..\\<script>'), 'acme-script');
  assert.equal(sanitizeCaseName('  Älice & 案例__Two  '), 'alice-two');
  assert.equal(sanitizeCaseName('...'), 'case');
  assert.equal(sanitizeCaseName(''), 'case');
  assert.match(sanitizeCaseName('A'.repeat(100)), /^[a-z0-9-_]{1,80}$/);
});

test('case JSON export hides block IDs without mutating stored evidence', () => {
  const record = {
    id: 'case-1', name: 'Example', entities: analysis.entities,
    relations: analysis.relations, events: analysis.events, claims: analysis.claims,
    analyses: [{ pageProvenance: { url: 'https://example.test/', blocks: [{ id: 'private-block', text:'Source passage' }] } }], warnings: [],
  };
  const snapshot = structuredClone(record);
  const serialized = serializeCase(record);
  const exported = JSON.parse(serialized);
  assert.equal(exported.entities[0].evidence_spans[0].quote, record.entities[0].evidence_spans[0].quote);
  assert.deepEqual(exported.analyses[0].pageProvenance.blocks, [{ text:'Source passage' }]);
  assert.doesNotMatch(serialized, /block_id|private-block/);
  assert.ok(serialized.endsWith('\n'));
  assert.deepEqual(record, snapshot);
});

test('SVG serializer uses element and attribute allowlists and leaves the source intact', () => {
  const { document, window } = parseHTML('<html><body></body></html>');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 400 300');
  svg.setAttribute('onload', 'alert(1)');
  svg.setAttribute('data-hostile', 'drop-me');
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  for (const [name, value] of Object.entries({
    x: '1', y: '2', width: '3', height: '4', fill: '#fff', stroke: '#000',
    'stroke-width': '2', style: 'fill:url(https://evil.test)', href: 'javascript:alert(1)',
  })) rect.setAttribute(name, value);
  const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  text.setAttribute('text-anchor', 'middle');
  text.setAttribute('font-size', '12');
  text.textContent = '<img src=x onerror=alert(1)>';
  const foreign = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
  const script = document.createElementNS('http://www.w3.org/2000/svg', 'script');
  const image = document.createElementNS('http://www.w3.org/2000/svg', 'image');
  image.setAttribute('xlink:href', 'https://evil.test/tracker');
  svg.append(rect, text, foreign, script, image);

  const output = serializeSvg(svg, { XMLSerializer });
  assert.match(output, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(output, /viewBox="0 0 400 300"/);
  assert.match(output, /fill="#fff"/);
  assert.match(output, /stroke-width="2"/);
  assert.match(output, /text-anchor="middle"/);
  assert.match(output, /font-size="12"/);
  assert.doesNotMatch(output, /onload\s*=|data-hostile|style\s*=|href\s*=|evil\.test|javascript:/i);
  assert.doesNotMatch(output, /<(?:script|foreignObject|image)\b/i);
  assert.match(output, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(svg.getAttribute('onload'), 'alert(1)', 'source chart is not mutated');
  assert.equal(svg.querySelectorAll('script, foreignObject, image').length, 3);
});

test('matrix and heatmap serializers construct CSP-locked HTML with DOM text nodes', () => {
  const hostile = structuredClone(analysis);
  hostile.entities[0].name = 'Alice <script>alert(1)</script>';
  hostile.claims[0].statement = 'Claim <img src=x onerror=alert(1)>';
  const { document, window } = parseHTML('<html><body></body></html>');
  for (const [output, tableClass] of [
    [serializeMatrixHtml(hostile, { document, XMLSerializer }), 'claim-matrix'],
    [serializeHeatmapHtml(hostile, extraction, { document, XMLSerializer }), 'heatmap-grid'],
  ]) {
    assert.match(output, /^<!doctype html>/i);
    const parsed = parseHTML(output);
    const csp = parsed.document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    assert.match(csp.getAttribute('content'), /default-src 'none'/);
    assert.ok(parsed.document.querySelector(`table.${tableClass}`));
    assert.match(parsed.document.body.textContent, /Alice <script>alert\(1\)<\/script>/);
    assert.equal(parsed.document.querySelectorAll('script, img, iframe, object, embed, foreignObject').length, 0);
    assert.equal(parsed.document.querySelectorAll('[onload], [onerror], [onclick]').length, 0);
    assert.doesNotMatch(output, /<script|<img|javascript:/i);
  }
});

test('demo fixtures resolve to packaged panel copies with a development fallback', async () => {
  const calls = [];
  const runtime = { getURL(path) { calls.push(path); return `chrome-extension://test/${path}`; } };
  assert.deepEqual(demoFixtureUrls(runtime), [
    'chrome-extension://test/panel/demo/analysis.json',
    'chrome-extension://test/panel/demo/blockmap.json',
  ]);
  assert.deepEqual(calls, ['panel/demo/analysis.json', 'panel/demo/blockmap.json']);
  const fallback = demoFixtureUrls(null);
  assert.ok(fallback.every((url) => url.startsWith('file:') && url.includes('/panel/demo/')));
  for (const name of ['analysis.json', 'blockmap.json']) {
    const packaged = JSON.parse(await readFile(new URL(`../panel/demo/${name}`, import.meta.url), 'utf8'));
    const source = JSON.parse(await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
    assert.deepEqual(packaged, source);
  }
});
