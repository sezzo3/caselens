import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createCaptureState, identifyPage, reduceCapture } from '../src/capture/session.js';
import { resolveNextControl, forbidden } from '../src/capture/next-picker.js';
import { sampleItems, captureScrollPositions, restoreScrollPositions } from '../src/capture/scroll.js';
import { loadFixture } from './helpers/load-fixture.mjs';

const page = (number, text = `Page ${number} unique evidence`) => ({
  url: `https://example.test/page/${number}`, canonicalUrl: `https://example.test/canonical/${number}`,
  text, blocks: [], tables: [], recordSets: [], truncated: false, omittedBlocks: 0,
});
async function addPage(state, extraction) {
  return reduceCapture(state, { type: 'page', extraction, ...await identifyPage(extraction) });
}
function started(mode = 'pagination') {
  return reduceCapture(createCaptureState(), { type: 'start', mode, tabId: 7, url: 'https://example.test/page/1' });
}

test('capture is read-only until explicit start and pagination preserves page URLs', async () => {
  const idle = createCaptureState();
  assert.equal(idle.active, false);
  assert.equal(idle.mode, 'single-page');
  let state = await addPage(idle, page(1));
  assert.equal(state.pages.length, 0, 'ordinary extraction does not start a capture');
  state = started();
  state = await addPage(state, page(1));
  state = await addPage(state, page(2));
  assert.deepEqual(state.pages.map((item) => item.url), ['https://example.test/page/1', 'https://example.test/page/2']);
  assert.equal(state.active, true);
});

test('repeated canonical URLs and repeated normalized-content SHA-256 stop pagination', async () => {
  let state = await addPage(started(), page(1));
  state = await addPage(state, { ...page(9), canonicalUrl: 'https://example.test/canonical/1', text: 'different' });
  assert.equal(state.stopReason, 'repeat-url');
  state = await addPage(started(), page(1, ' Same   evidence\n'));
  state = await addPage(state, page(2, 'same evidence'));
  assert.equal(state.stopReason, 'repeat-content');
  assert.equal(state.pages.length, 1);
});

test('disabled, missing, and cross-origin Next controls stop safely', () => {
  assert.equal(reduceCapture(started(), { type: 'next', control: null }).stopReason, 'missing-next');
  assert.equal(reduceCapture(started(), { type: 'next', control: { disabled: true } }).stopReason, 'disabled-next');
  assert.equal(reduceCapture(started(), { type: 'next', control: { crossOrigin: true } }).stopReason, 'cross-origin');
});

test('pagination stops on its fifth page and cancellation is final', async () => {
  let state = started();
  for (let number = 1; number <= 5; number += 1) state = await addPage(state, page(number));
  assert.equal(state.pages.length, 5);
  assert.equal(state.stopReason, 'max-pages');
  const cancelled = reduceCapture(started(), { type: 'cancel' });
  assert.equal(cancelled.stopReason, 'cancelled');
  assert.equal((await addPage(cancelled, page(1))).pages.length, 0);
});

test('infinite scroll stops after three unchanged samples and harvests every iteration', () => {
  let state = started('infinite-scroll');
  state = reduceCapture(state, { type: 'scroll-sample', items: [{ text: 'a' }], rows: [{ id: 1, text: 'one' }] });
  for (let index = 0; index < 3; index += 1) {
    state = reduceCapture(state, { type: 'scroll-sample', items: [{ text: 'a' }], rows: [{ id: 1, text: 'one' }, { id: 2, text: 'two' }] });
  }
  assert.equal(state.stopReason, 'scroll-stagnant');
  assert.deepEqual(state.rows.map((row) => row.id), [1, 2]);
});

test('virtualized lists with flat item counts progress when first/last samples change', () => {
  let state = started('infinite-scroll');
  state = reduceCapture(state, { type: 'scroll-sample', items: [{ text: 'one', y: 0 }], rows: [{ id: 1 }] });
  state = reduceCapture(state, { type: 'scroll-sample', items: [{ text: 'two', y: 0 }], rows: [{ id: 2 }] });
  assert.equal(state.unchangedIterations, 0);
  assert.equal(state.scrollCount, 2);
  assert.deepEqual(state.rows.map((row) => row.id), [1, 2]);
});

test('scroll, row, URL and tab caps stop capture', () => {
  let state = started('infinite-scroll');
  for (let index = 0; index < 20; index += 1) state = reduceCapture(state, { type: 'scroll-sample', items: [{ text: `item ${index}` }], rows: [] });
  assert.equal(state.stopReason, 'max-scrolls');
  state = reduceCapture(started('infinite-scroll'), { type: 'scroll-sample', items: [{ text: 'new' }], rows: Array.from({ length: 501 }, (_, id) => ({ id })) });
  assert.equal(state.rows.length, 500);
  assert.equal(state.stopReason, 'max-rows');
  assert.equal(reduceCapture(started(), { type: 'url-changed' }).stopReason, 'url-changed');
  assert.equal(reduceCapture(started(), { type: 'tab-changed' }).stopReason, 'tab-changed');
});

test('capture enforces an overall time cap', () => {
  const state = reduceCapture(createCaptureState(), { type: 'start', mode: 'infinite-scroll', tabId: 7, url: 'https://example.test/', now: 1000 });
  const expired = reduceCapture(state, { type: 'tick', now: 121_000 });
  assert.equal(expired.stopReason, 'timeout');
  assert.equal(expired.active, false);
});

test('Next resolution prefers same-origin rel=next and rejects forbidden controls', async () => {
  const fixture = await loadFixture('pagination-1.html', { url: 'https://example.test/page/1' });
  const next = resolveNextControl(fixture.document, { url: fixture.url });
  assert.equal(next.kind, 'anchor');
  assert.equal(next.href, 'https://example.test/page/pagination-2.html');
  assert.equal(next.sameOrigin, true);
  assert.equal(next.disabled, false);
  const { document } = parseHTML('<html><body><button class="consent-next">Accept and continue</button><a href="https://other.test/next">Next</a></body></html>');
  assert.equal(resolveNextControl(document, { url: 'https://example.test/', picked: document.querySelector('button') }).forbidden, true);
  assert.equal(resolveNextControl(document, { url: 'https://example.test/', picked: document.querySelector('a') }).sameOrigin, false);
});

test('F2: shared forbidden-control matching checks all labels without loose substring hits', () => {
  const { document } = parseHTML('<html><body><button id="next" aria-label="Accept cookies" title="Continue">Next</button><button id="safe" class="accepted-format">MyAcceptron next</button></body></html>');
  assert.equal(forbidden(document.querySelector('#next')), true);
  assert.equal(forbidden(document.querySelector('#safe')), false);
  assert.equal(forbidden('next Accept cookies'), true);
  assert.equal(forbidden('accepted-format MyAcceptron next'), false);
});

test('scroll samples include first/last ten text and rects and positions restore', () => {
  const items = Array.from({ length: 25 }, (_, index) => ({ textContent: `item ${index}`, getBoundingClientRect: () => ({ x: 0, y: index, width: 100, height: 20 }) }));
  const sample = sampleItems(items);
  assert.equal(sample.length, 20);
  assert.equal(sample[0].text, 'item 0');
  assert.equal(sample.at(-1).y, 24);
  const win = { scrollX: 10, scrollY: 20, scrollTo(x, y) { this.scrollX = x; this.scrollY = y; } };
  const ancestor = { scrollLeft: 3, scrollTop: 4 };
  const saved = captureScrollPositions(win, [ancestor]);
  win.scrollTo(0, 99);
  ancestor.scrollTop = 99;
  restoreScrollPositions(win, saved);
  assert.equal(win.scrollY, 20);
  assert.equal(ancestor.scrollTop, 4);
});

test('infinite-scroll capture initialises the extractor and returns the collected rows in its page result', async () => {
  const {CaptureSession} = await import('../src/capture/session.js');
  const baseline = { ...page(1),recordSets:[{columns:['Name'],rows:[{Name:'First'}]}] };
  let installed = false, capture;
  const listeners = {addListener(){},removeListener(){}};
  const chrome = {
    storage:{local:{async set(){}}},
    tabs:{onActivated:listeners,onUpdated:listeners},
    scripting:{async executeScript({files,func}) {
      if(files) { installed=true; return [{result:baseline}]; }
      if(String(func).includes('const harvest')) throw new Error('Unexpected wrapper');
      if(String(func).includes('const extraction')) {
        assert.ok(installed);
        return [{result:{extraction:{...baseline,recordSets:[{columns:['Name'],rows:[{Name:'Second'}]}]}, items:[]}}];
      }
      return [{}];
    }},
  };
  capture = new CaptureSession(chrome,{tabId:7,mode:'infinite-scroll',url:baseline.url,onProgress(state){
    if (state.active && state.scrollCount === 1) void capture.cancel();
  }});
  const result = await capture.start();
  assert.equal(result.pages[0].recordSets[0].rows[0].Name,'Second');
  assert.match(result.text,/Second/);
});

test('capture finishes with a failure status without saving raw evidence', async () => {
  const {CaptureSession}=await import('../src/capture/session.js');
  let saved;
  const session=new CaptureSession({
    storage:{local:{async set(){assert.fail('capture must not persist progress or evidence');}}},
    tabs:{onActivated:{addListener(){},removeListener(){}}},
    scripting:{async executeScript(){throw Error('No extraction available');}},
  },{tabId:7,url:'https://example.test/',mode:'pagination',onProgress(value){saved=value;}});
  await assert.rejects(session.start(),/No extraction available/);
  assert.equal(saved.active,false);
  assert.equal(saved.stopReason,'capture-failed');
  assert.ok(!Object.hasOwn(saved,'result'));
  assert.ok(!Object.hasOwn(saved,'startUrl'));
});

test('completed pagination returns page evidence and a usable progress total', async () => {
  const {CaptureSession}=await import('../src/capture/session.js');
  const extraction={...page(1),blocks:[{id:'b0',path:'main > p',type:'p',text:'Evidence on page one'}]};
  const progress=[];
  const session=new CaptureSession({
    tabs:{onActivated:{addListener(){},removeListener(){}}},
    scripting:{async executeScript(options){return [{result:options.files?extraction:null}];}},
  },{tabId:7,url:extraction.url,mode:'pagination',onProgress:value=>progress.push(value)});
  const result=await session.start();
  assert.equal(result.capture.stopReason,'missing-next');
  assert.match(result.text,/Evidence on page one/);
  assert.ok(progress.some(p=>p.progress===1&&p.maxProgress===5));
});

test('stop releases a capture even if the browser never returns from script execution', async () => {
  const {CaptureSession}=await import('../src/capture/session.js');
  const session=new CaptureSession({
    tabs:{onActivated:{addListener(){},removeListener(){}}},
    scripting:{executeScript(){return new Promise(()=>{});}},
  },{tabId:7,url:page(1).url,mode:'pagination'});
  const pending=session.start();
  await new Promise(resolve=>setImmediate(resolve));
  await session.cancel();
  const result=await pending;
  assert.equal(result.capture.stopReason,'cancelled');
});
