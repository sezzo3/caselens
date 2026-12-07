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

test('computed-hidden content is removed before parsing, without changing the live DOM', () => {
  const {document} = parseHTML('<html><body><main><p>Visible <strong>CaseLens</strong>, not hidden.</p><section class="off"><p>INVISIBLE_SENTINEL</p></section></main></body></html>');
  const result = extractPage(document,{url,Defuddle:null,Readability:null,styleOf:element=>({display:element.matches('.off')?'none':'block'})});
  assert.deepEqual(result.blocks.map(block=>block.text),['Visible CaseLens, not hidden.']);
  assert.doesNotMatch(result.text,/INVISIBLE_SENTINEL/);
  assert.ok(document.querySelector('.off'));
});

test('ordinary articles keep headings, numbered paragraphs and inline emphasis as prose', () => {
  const {document} = parseHTML('<html><body><main><h1>Case chronology</h1>'+
    Array.from({length:5},(_,i)=>'<p>Paragraph '+i+' says Alice <strong>met Bob</strong> in April.</p>').join('')+
    '</main></body></html>');
  const r=extractPage(document,{url,Defuddle:null,Readability:null});
  assert.equal(r.recordSets.length,0);
  assert.equal(r.blocks.length,6);
  assert.equal(r.blocks[0].text,'Case chronology');
  assert.equal(r.blocks[5].text,'Paragraph 4 says Alice met Bob in April.');
});

test('an oversized paragraph yields bounded valid evidence instead of dropping the whole paragraph', async () => {
  const {validateExtraction}=await import('../src/extract/contract.js');
  const {document}=parseHTML('<html><body><main><h1>Heading</h1><p>'+ 'Visible dated evidence. '.repeat(4200)+'</p></main></body></html>');
  const r=extractPage(document,{url,Defuddle:null,Readability:null});
  assert.equal(validateExtraction(r),true);
  assert.ok(r.blocks.length>4 && r.omittedBlocks>0 && r.truncated);
  assert.match(r.text,/Visible dated evidence/);
  assert.ok(r.blocks.every(block=>r.text.includes(block.text)));
  assert.ok(r.text.length<=60000);
});

test('div-wrapped and section-wrapped prose retains headings and words around emphasis', async () => {
  const html='<html><body><main><h1>Case chronology</h1>'+
    Array.from({length:5},(_,i)=>'<div><p>Alice <strong>met Bob '+i+'</strong> in April.</p></div>').join('')+
    Array.from({length:4},(_,i)=>'<section><h2>Chapter '+i+'</h2><p>News from the hearing '+i+'.</p></section>').join('')+
    '</main></body></html>';
  const extracted=extractPage(parseHTML(html).document,{url,Defuddle:null,Readability:null});
  assert.equal(extracted.recordSets.length,0);
  assert.ok(extracted.blocks.some(b=>b.text==='Alice met Bob 0 in April.'));
  assert.ok(extracted.blocks.some(b=>b.text==='Chapter 3'));
});

test('a large structured table remains valid, retains later rows, and discloses clipping or omissions', async () => {
  const {validateExtraction}=await import('../src/extract/contract.js');
  const title='Caption'.repeat(500), heading='Heading'.repeat(150), big='Long primary text. '.repeat(310);
  const rows=Array.from({length:500},(_,i)=>'<tr><td>Case '+i+'</td><td>'+big+'</td></tr>').join('');
  const {document}=parseHTML('<html><body><main><table><caption>'+title+'</caption><tr><th>'+heading+'</th><th>Evidence</th></tr>'+rows+'</table></main></body></html>');
  const extracted=extractPage(document,{url,Defuddle:null,Readability:null});
  assert.equal(validateExtraction(extracted),true);
  assert.ok(extracted.truncated);
  assert.ok(extracted.extraction.warnings.some(w=>w.startsWith('structured-rows-omitted:')));
  assert.ok(extracted.extraction.warnings.includes('structured-value-limit-reached'));
  assert.ok(extracted.tables[0].rows.length>2);
});

test('an oversized serialized table row does not prevent retaining a following small row', () => {
  const output=serializeExtraction({tables:[{id:'t0',caption:'Evidence',path:'table',columns:['Value'],rows:[
    {Value:'X'.repeat(2000)},{Value:'It was later confirmed.'},
  ]}]},{maxChars:160});
  assert.equal(output.truncated,true);
  assert.equal(output.omittedRows,1);
  assert.match(output.text,/It was later confirmed/);
  assert.equal(output.tables[0].rows.length,1);
});

test('plain text runs around child paragraphs and article siblings survive in order', () => {
  const {document}=parseHTML('<html><body><main><h1>Case chronology</h1><section>Direct lead <strong>with emphasis</strong>.<p>Quoted paragraph.</p>Direct tail.</section><article><span>Short bare article.</span></article></main></body></html>');
  const result=extractPage(document,{url,Defuddle:null,Readability:null});
  assert.deepEqual(result.blocks.map(b=>b.text),['Case chronology','Direct lead with emphasis.','Quoted paragraph.','Direct tail.','Short bare article.']);
});

test('a record set keeps the observed total when only 500 rows are retained', async () => {
  const {validateExtraction}=await import('../src/extract/contract.js');
  const {document}=parseHTML('<html><body><main><section>'+Array.from({length:620},(_,i)=>'<article><h2>Case '+i+'</h2><time datetime="2026-01-01">January 1</time><span>$'+i+'</span></article>').join('')+'</section></main></body></html>');
  const result=extractPage(document,{url,Defuddle:null,Readability:null});
  assert.equal(result.recordSets[0].itemCount,620);
  assert.equal(result.recordSets[0].rows.length,500);
  assert.equal(validateExtraction(result),true);
  assert.ok(result.truncated);
});
