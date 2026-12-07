import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getDocument, GlobalWorkerOptions } from '../vendor/pdfjs/pdf.mjs';
import { pdfItemsToLines } from '../src/pdf/text.js';

GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
import { extractPdf } from '../src/pdf/offscreen.js';
import { validateExtraction } from '../src/extract/contract.js';

const fixtureUrl = new URL('./fixtures/', import.meta.url);

test('PDF items become reading-order lines on hasEOL and Y changes with page numbers', async () => {
  const fixture = JSON.parse(await readFile(new URL('pdf-items.json', fixtureUrl), 'utf8'));
  const lines = fixture.pages.flatMap((page) => pdfItemsToLines(page.items, page.pageNumber));
  assert.deepEqual(lines, [
    { text: 'CaseLens PDF', pageNumber: 1 },
    { text: 'First line wrapped', pageNumber: 1 },
    { text: 'Next line', pageNumber: 1 },
    { text: 'Second page evidence', pageNumber: 2 },
  ]);
});

test('packaged PDF.js extracts known text from both fixture pages', async () => {
  const data = new Uint8Array(await readFile(new URL('pdf-text.pdf', fixtureUrl)));
  const task = getDocument({ data, isEvalSupported: false, disableFontFace: true });
  try {
    const pdf = await task.promise;
    assert.equal(pdf.numPages, 2);
    const lines = [];
    for (const pageNumber of [1, 2]) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      lines.push(...pdfItemsToLines(content.items, pageNumber));
      page.cleanup();
    }
    assert.ok(lines.some((line) => line.pageNumber === 1 && line.text.includes('CaseLens PDF page one')));
    assert.ok(lines.some((line) => line.pageNumber === 2 && line.text.includes('Second page evidence')));
  } finally {
    await task.destroy();
  }
});

function fakePdfjs({ items = [], error = null } = {}) {
  const state = { destroyed: false, options: null };
  return { state, getDocument(options) {
    state.options = options;
    return {
      promise: error ? Promise.reject(error) : Promise.resolve({
        numPages: 1,
        async getPage() { return { async getTextContent() { return { items }; }, cleanup() {} }; },
      }),
      async destroy() { state.destroyed = true; },
    };
  } };
}

test('empty or scanned PDFs return a no-text warning and never invoke OCR', async () => {
  const fake = fakePdfjs();
  const result = await extractPdf('https://example.test/scanned.pdf', fake);
  assert.equal(fake.state.options.withCredentials, true);
  assert.equal(fake.state.options.isEvalSupported, false);
  assert.equal(result.text, '');
  assert.deepEqual(result.extraction.warnings, ['no-text-layer-ocr-not-supported']);
  assert.equal(result.extraction.strategy, 'pdf');
  assert.equal(validateExtraction(result), true);
  assert.equal(fake.state.destroyed, true);
});

test('encrypted and failed PDF loads reject cleanly and destroy loading tasks', async () => {
  for (const message of ['Password required', 'Invalid PDF structure']) {
    const fake = fakePdfjs({ error: new Error(message) });
    await assert.rejects(extractPdf('https://example.test/bad.pdf', fake), /PDF extraction failed/);
    assert.equal(fake.state.destroyed, true);
  }
});

test('PDF serialization stops at a complete-line character boundary', async () => {
  const items = Array.from({ length: 8 }, (_, index) => ({
    str: `Evidence line ${index} ${'x'.repeat(35)}`, transform: [1, 0, 0, 1, 20, 700 - index * 20], hasEOL: true,
  }));
  const fake = fakePdfjs({ items });
  const result = await extractPdf('https://example.test/long.pdf', fake, { maxChars: 140 });
  assert.equal(result.truncated, true);
  assert.ok(result.text.length <= 140);
  assert.ok(result.blocks.length > 0 && result.blocks.length < 8);
  assert.ok(result.extraction.warnings.includes('text-budget-reached'));
});

test('oversized PDFs still read their first 100 pages and disclose the page cap', async () => {
  const read = [];
  const result = await extractPdf('https://example.test/large.pdf',{getDocument(){return {
    promise:Promise.resolve({numPages:101,async getPage(page){read.push(page);return {
      async getTextContent(){return {items:[{str:'Visible PDF excerpt '+page}]};}, cleanup(){},
    };}}), async destroy(){},
  };}});
  assert.equal(read.length,100);
  assert.equal(result.blocks.at(-1).pageNumber,100);
  assert.equal(result.truncated,true);
  assert.ok(result.extraction.warnings.includes('pdf-page-limit-reached'));
  assert.ok(!result.extraction.warnings.includes('no-text-layer-ocr-not-supported'));
});

test('a very long PDF line is captured in chunks; unvisited pages are disclosed', async () => {
  const fake={getDocument(){return {promise:Promise.resolve({numPages:4,async getPage(){return {
    async getTextContent(){return {items:[{str:'Visible evidence on the record. '.repeat(600)}]};}, cleanup(){},
  };}}),async destroy(){}};}};
  const result=await extractPdf('https://example.test/large.pdf',fake,{maxChars:4800});
  assert.ok(result.blocks.length>=2 && result.text.includes('Visible evidence'));
  assert.ok(result.extraction.warnings.includes('pdf-pages-not-read:3'));
  assert.ok(!result.extraction.warnings.includes('no-text-layer-ocr-not-supported'));
  assert.equal(validateExtraction(result),true);
});

test('PDF download limit aborts during loading',async()=>{
  let cleaned=false;
  const task={promise:new Promise(()=>{}),async destroy(){cleaned=true;}};
  const fake={getDocument(){setTimeout(()=>task.onProgress({loaded:51,total:51}),0);return task;}};
  await assert.rejects(extractPdf('https://example.test/large.pdf',fake,{maxBytes:50,timeoutMs:200}),/download limit/);
  assert.equal(cleaned,true);
});

test('PDF advertised download length is checked even with no progress callback',async()=>{
  const task={promise:Promise.resolve({numPages:0,getDownloadInfo:()=>Promise.resolve({length:51})}),async destroy(){}};
  await assert.rejects(extractPdf('https://example.test/large.pdf',{getDocument:()=>task},{maxBytes:50}),/download limit/);
});

test('PDF extraction timeout survives a stuck cleanup task',async()=>{
  const task={promise:new Promise(()=>{}),destroy:()=>new Promise(()=>{})};
  await assert.rejects(extractPdf('https://example.test/slow.pdf',{getDocument:()=>task},{timeoutMs:15}),/time limit/);
});
