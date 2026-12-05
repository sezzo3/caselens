import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { extractBlocks } from '../src/extract/blocks.js';
import { serializeExtraction, serializePages } from '../src/extract/serialize.js';
import { extractPage } from '../src/extract.js';
import { loadFixture } from './helpers/load-fixture.mjs';

const url = 'https://example.test/evidence';

test('blocks retain DOM order, stable IDs and paths without nested duplicates', () => {
  const { document } = parseHTML(`<!doctype html><html><body><main>
    <h1>Case heading</h1><p>Short fact.</p>
    <ul><li>Outer item<p>Nested paragraph must not repeat.</p></li></ul>
    <blockquote>Quoted finding<p>Nested quote paragraph.</p></blockquote>
    <pre>line one\n  line two</pre><p>Repeat me.</p><p>Repeat me.</p>
  </main></body></html>`);
  const root = document.querySelector('main');
  const first = extractBlocks(root, { url });
  const second = extractBlocks(root, { url });
  assert.deepEqual(first, second);
  assert.deepEqual(first.map((block) => block.id), first.map((_, index) => `b${index}`));
  assert.deepEqual(first.map((block) => block.type), ['h1', 'p', 'li', 'quote', 'code', 'p']);
  assert.equal(first.filter((block) => /Nested paragraph|Nested quote paragraph/.test(block.text)).length, 2);
  assert.equal(first.filter((block) => block.text === 'Repeat me.').length, 1);
  assert.equal(first.find((block) => block.type === 'code').text, 'line one\n  line two');
  assert.ok(first.every((block) => block.path && block.sourceUrl === url && block.pageNumber === null));
});

test('F-D: table and card content is structured, never re-emitted as prose', async () => {
  const fixture = await loadFixture('cards.html');
  const table = fixture.document.createElement('table');
  table.innerHTML = '<caption>Card facts</caption><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>TABLE_CELL_SENTINEL</td><td>42</td></tr></tbody>';
  for (const card of fixture.document.querySelectorAll('#results article')) card.append(table.cloneNode(true));
  const result = extractPage(fixture.document, { url: fixture.url, styleOf: fixture.styleOf, rectOf: fixture.rectOf, Defuddle: null, Readability: null });
  assert.ok(result.tables.length > 0);
  assert.equal(result.recordSets.length, 1);
  const prose = result.blocks.map((block) => block.text).join('\n');
  assert.doesNotMatch(prose, /Case Alpha|TABLE_CELL_SENTINEL/);
  assert.match(result.text, /\[t0\]/);
  assert.match(result.text, /\[r0\]/);
  assert.doesNotMatch(result.text.split('\n').filter((line) => /^\[b/.test(line)).join('\n'), /Case Alpha|TABLE_CELL_SENTINEL/);
});

test('serialization truncates only at block boundaries with an exact omitted count', () => {
  const blocks = Array.from({ length: 400 }, (_, index) => ({
    id: `b${index}`, type: 'p', text: `Finding ${index} ${'x'.repeat(180)}`,
    path: `main > p:nth-of-type(${index + 1})`, sourceUrl: url, pageNumber: null,
  }));
  const result = serializeExtraction({ blocks, tables: [], recordSets: [] });
  assert.equal(result.truncated, true);
  assert.ok(result.text.length <= 60_000);
  assert.ok(result.text.endsWith('\n') || result.text.length === 0);
  const emitted = (result.text.match(/^\[b\d+\|/gm) || []).length;
  assert.ok(emitted > 0 && emitted < blocks.length);
  assert.equal(result.omittedBlocks, blocks.length - emitted);
  assert.equal(result.text.includes('x'.repeat(181)), false, 'no fabricated or sliced content');
});

test('only OG image metadata survives; inline/media/data payload sentinels do not', () => {
  const { document } = parseHTML(`<!doctype html><html><head>
    <meta property="og:image" content="/cover.jpg"><meta property="og:image:alt" content="Cover">
    <link rel="icon" href="FAVICON_SENTINEL.ico"></head><body><main>
    <h1>Evidence</h1><p>Visible factual prose.</p><picture><source srcset="SRCSET_SENTINEL"><img src="data:image/png;base64,INLINE_SENTINEL" alt="secret"></picture>
  </main></body></html>`);
  const result = extractPage(document, { url, Defuddle: null, Readability: null });
  assert.deepEqual(result.image, { url: 'https://example.test/cover.jpg', alt: 'Cover' });
  const withoutPermittedImage = JSON.stringify({ ...result, image: null });
  assert.doesNotMatch(withoutPermittedImage, /INLINE_SENTINEL|SRCSET_SENTINEL|FAVICON_SENTINEL|<img|!\[/i);
});

test('multipage serialization prefixes page provenance and shares one budget', () => {
  const makePage = (page) => ({ url: `https://example.test/page/${page}`, blocks: [{ id: 'b0', type: 'p', text: `Page ${page} evidence`, path: 'main > p', sourceUrl: `https://example.test/page/${page}`, pageNumber: null }], tables: [], recordSets: [] });
  const result = serializePages([makePage(1), makePage(2)]);
  assert.match(result.text, /^\[Page 1: https:\/\/example\.test\/page\/1\]/);
  assert.match(result.text, /\[Page 2: https:\/\/example\.test\/page\/2\]/);
  assert.match(result.text, /\[b0\|p\|/);
  const bounded = serializePages([makePage(1), makePage(2)], { maxChars: 65 });
  assert.ok(bounded.text.length <= 65);
  assert.equal(bounded.truncated, true);
});

test('P2-A: full extractPage removes the paywall without revealing hidden text', async () => {
  const fixture = await loadFixture('paywall.html');
  const result = extractPage(fixture.document, { url: fixture.url, styleOf: fixture.styleOf, rectOf: fixture.rectOf });
  assert.match(result.text, /CONTENT_SENTINEL visible excerpt remains/);
  assert.doesNotMatch(result.text, /BOILERPLATE_SENTINEL|HIDDEN_SENTINEL/);
  assert.equal(result.blocks.some((block) => /HIDDEN_SENTINEL/.test(block.text)), false);
});
