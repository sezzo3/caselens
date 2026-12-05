import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extractPage } from '../src/extract.js';
import { validateExtraction } from '../src/extract/contract.js';
import { routeExtraction, tabUrlError } from '../src/pdf/router.js';
import { loadFixture } from './helpers/load-fixture.mjs';

test('complete integration fixture satisfies the contract with metadata, tables and records', async () => {
  const fixture = await loadFixture('integration.html', { url: 'https://example.test/integrated' });
  const first = extractPage(fixture.document, { url: fixture.url, ...fixture.adapters });
  const second = extractPage(fixture.document, { url: fixture.url, ...fixture.adapters });
  assert.equal(validateExtraction(first), true);
  assert.deepEqual(second, first);
  assert.equal(first.title, 'Integrated structured report');
  assert.equal(first.extraction.strategy, 'semantic');
  assert.ok(first.analysisHints.entities.some((entity) => entity.name === 'Integration Reporter'));
  assert.equal(first.tables[0].id, 't0');
  assert.equal(first.recordSets[0].id, 'r0');
  assert.deepEqual(first.image, { url: 'https://example.test/integrated-cover.jpg', alt: 'Integrated cover' });
  assert.ok(first.text.includes('CONTENT_SENTINEL integration evidence paragraph one.'));
  assert.ok(!first.text.includes('BOILERPLATE_SENTINEL'));
});

test('F1: the infinite-scroll bare-text fixture yields five structured rows and text', async () => {
  const fixture = await loadFixture('infinite-scroll.html');
  const result = extractPage(fixture.document, { url: fixture.url, ...fixture.adapters });
  assert.equal(result.recordSets.length, 1);
  assert.equal(result.recordSets[0].rows.length, 5);
  assert.ok(result.recordSets[0].rows.every((row) => row.value));
  assert.ok(result.text.includes('CONTENT_SENTINEL initial item one'));
  assert.ok(result.text.includes('CONTENT_SENTINEL loaded item four'));
});

test('PDF routing uses URL, content type, and explicit PDF embeds', () => {
  assert.deepEqual(routeExtraction({ url: 'https://example.test/report.pdf?download=1' }), {
    kind: 'pdf', url: 'https://example.test/report.pdf?download=1',
  });
  assert.deepEqual(routeExtraction({ url: 'https://example.test/download', contentType: 'application/pdf; charset=binary' }), {
    kind: 'pdf', url: 'https://example.test/download',
  });
  assert.deepEqual(routeExtraction({ url: 'https://example.test/page', embedUrl: '/evidence.pdf' }), {
    kind: 'pdf', url: 'https://example.test/evidence.pdf',
  });
  assert.deepEqual(routeExtraction({ url: 'https://example.test/page' }), { kind: 'html', url: 'https://example.test/page' });
});

test('restricted active-tab URLs produce friendly errors', () => {
  assert.match(tabUrlError('chrome://settings'), /cannot analyse chrome:\/\//);
  assert.match(tabUrlError('https://chromewebstore.google.com/detail/extension'), /Chrome Web Store/);
  assert.equal(tabUrlError('https://example.test/'), null);
});

test('panel rendering never assigns untrusted values through HTML parsers', async () => {
  const panel = await readFile(new URL('../panel/panel.js', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});
