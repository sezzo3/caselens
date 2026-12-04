import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFixture } from './helpers/load-fixture.mjs';
import { validateExtraction } from '../src/extract/contract.js';

const validExtraction = () => ({
  schemaVersion: 1,
  kind: 'html',
  url: 'https://example.test/article',
  canonicalUrl: 'https://example.test/article',
  title: 'Fixture article',
  lang: 'en',
  siteName: 'Example',
  author: 'A. Reporter',
  publishedAt: null,
  modifiedAt: null,
  description: null,
  sourceType: 'news',
  image: null,
  metadata: { openGraph: {}, jsonLd: [], microdata: [] },
  analysisHints: { entities: [], events: [], claims: [] },
  blocks: [{ id: 'b0', type: 'p', text: 'CONTENT_SENTINEL article evidence.', path: 'article/p[1]', sourceUrl: 'https://example.test/article', pageNumber: null }],
  tables: [],
  recordSets: [],
  text: 'CONTENT_SENTINEL article evidence.',
  truncated: false,
  omittedBlocks: 0,
  extraction: { strategy: 'semantic', confidence: 'high', warnings: [] },
});

test('fixture harness loads article and explicit style/rect adapters', async () => {
  const { document, styleOf, rectOf } = await loadFixture('article.html');
  assert.match(document.querySelector('article').textContent, /CONTENT_SENTINEL/);
  assert.match(document.querySelector('nav').textContent, /BOILERPLATE_SENTINEL/);
  assert.equal(styleOf(document.querySelector('[data-test-hidden]')).display, 'none');
  assert.equal(styleOf(document.querySelector('[data-test-position]')).position, 'sticky');
  assert.equal(rectOf(document.querySelector('[data-test-width]')).width, 640);
});

test('minimal valid PageExtraction passes contract validation', () => {
  assert.equal(validateExtraction(validExtraction()), true);
});

test('missing blocks fails contract validation', () => {
  const value = validExtraction();
  delete value.blocks;
  assert.equal(validateExtraction(value), false);
});

test('invalid block type fails contract validation', () => {
  const value = validExtraction();
  value.blocks[0].type = 'div';
  assert.equal(validateExtraction(value), false);
});

test('non-http image URL fails contract validation', () => {
  const value = validExtraction();
  value.image = { url: 'data:image/png;base64,AAAA', alt: 'not allowed' };
  assert.equal(validateExtraction(value), false);
});

test('text over 60000 characters fails contract validation', () => {
  const value = validExtraction();
  value.text = 'x'.repeat(60_001);
  assert.equal(validateExtraction(value), false);
});

test('unknown extraction keys and dangerous raw metadata keys fail validation', () => {
  const extra = validExtraction();
  extra.unexpected = true;
  assert.equal(validateExtraction(extra), false);

  const dangerous = validExtraction();
  dangerous.metadata.jsonLd = [JSON.parse('{"@type":"Person","__proto__":{"polluted":true}}')];
  assert.equal(validateExtraction(dangerous), false);
  assert.equal({}.polluted, undefined);
});

test('analysis hint caps are enforced', () => {
  const value = validExtraction();
  value.analysisHints.entities = Array.from({ length: 101 }, (_, index) => ({
    type: 'Person', name: `Person ${index}`, source: 'json-ld',
  }));
  assert.equal(validateExtraction(value), false);
});
