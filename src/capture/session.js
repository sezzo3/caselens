import { serializeExtraction, serializePages } from '../extract/serialize.js';
import { forbidden } from './next-picker.js';

export const CAPTURE_CAPS = Object.freeze({ maxPages: 5, maxScrolls: 20, maxRows: 500, stagnantIterations: 3, maxChars: 60_000, maxDurationMs: 120_000, navigationTimeoutMs: 15_000 });

export function createCaptureState() {
  return {
    active: false, mode: 'single-page', tabId: null, startUrl: null, startedAt: null,
    pages: [], rows: [], canonicalUrls: [], digests: [], rowKeys: [],
    scrollCount: 0, unchangedIterations: 0, previousSample: null,
    stopReason: null, warnings: [], caps: CAPTURE_CAPS,
  };
}

export function normalizeForDigest(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export async function identifyPage(extraction) {
  const normalized = normalizeForDigest(extraction.text);
  const bytes = new TextEncoder().encode(normalized);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  let canonicalUrl = extraction.canonicalUrl || extraction.url;
  try { const parsed = new URL(canonicalUrl); parsed.hash = ''; canonicalUrl = parsed.href; } catch { /* extractor validates URLs */ }
  return { canonicalUrl, digest: hex };
}

function stop(state, stopReason) {
  return { ...state, active: false, stopReason };
}

/** Pure capture state machine. Events are no-ops unless Start capture was explicit. */
export function reduceCapture(state, event) {
  if (event.type === 'start') {
    return { ...createCaptureState(), active: true, mode: event.mode, tabId: event.tabId, startUrl: event.url, startedAt: event.now ?? Date.now() };
  }
  if (event.type === 'cancel') return stop(state, 'cancelled');
  if (!state.active) return state;
  if (event.type === 'tick') {
    return event.now - state.startedAt >= CAPTURE_CAPS.maxDurationMs ? stop(state, 'timeout') : state;
  }
  if (event.type === 'url-changed') return stop(state, 'url-changed');
  if (event.type === 'tab-changed') return stop(state, 'tab-changed');
  if (event.type === 'next') {
    if (!event.control) return stop(state, 'missing-next');
    if (event.control.disabled) return stop(state, 'disabled-next');
    if (event.control.crossOrigin) return stop(state, 'cross-origin');
    return state;
  }
  if (event.type === 'page' && state.mode === 'pagination') {
    if (state.canonicalUrls.includes(event.canonicalUrl)) return stop(state, 'repeat-url');
    if (state.digests.includes(event.digest)) return stop(state, 'repeat-content');
    const next = {
      ...state,
      pages: [...state.pages, event.extraction],
      canonicalUrls: [...state.canonicalUrls, event.canonicalUrl],
      digests: [...state.digests, event.digest],
    };
    return next.pages.length >= CAPTURE_CAPS.maxPages ? stop(next, 'max-pages') : next;
  }
  if (event.type === 'scroll-sample' && state.mode === 'infinite-scroll') {
    const rowKeys = [...state.rowKeys];
    const rows = [...state.rows];
    for (const row of event.rows || []) {
      const key = JSON.stringify(row);
      if (rowKeys.includes(key)) continue;
      if (rows.length >= CAPTURE_CAPS.maxRows) break;
      rowKeys.push(key);
      rows.push(row);
    }
    const sample = JSON.stringify(event.items || []);
    const unchangedIterations = sample === state.previousSample ? state.unchangedIterations + 1 : 0;
    let next = {
      ...state, rows, rowKeys, previousSample: sample, unchangedIterations,
      scrollCount: state.scrollCount + 1,
    };
    if (rows.length >= CAPTURE_CAPS.maxRows) return stop(next, 'max-rows');
    if (next.scrollCount >= CAPTURE_CAPS.maxScrolls) return stop(next, 'max-scrolls');
    if (unchangedIterations >= CAPTURE_CAPS.stagnantIterations) return stop(next, 'scroll-stagnant');
    return next;
  }
  return state;
}

function resultFor(state) {
  if (state.mode === 'pagination') {
    const serialized = serializePages(state.pages, { maxChars: CAPTURE_CAPS.maxChars });
    return { kind: 'html-multipage', pages: serialized.pages, text: serialized.text, truncated: serialized.truncated, warnings: [...state.warnings,...(serialized.omittedRows ? [`structured-rows-omitted:${serialized.omittedRows}`] : [])], capture: publicState(state) };
  }
  const columns = Array.from(new Set(state.rows.flatMap((row) => Object.keys(row)))).slice(0, 50);
  const recordSets = state.rows.length ? [{ id: 'r0', path: '', itemCount: state.rows.length, columns, rows: state.rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? '']))) }] : [];
  const serialized = serializeExtraction({ blocks: [], tables: [], recordSets }, { maxChars: CAPTURE_CAPS.maxChars });
  const pages = state.pages.slice(0, 1).map(page => ({...page, recordSets: serialized.recordSets}));
  return { kind: 'html-multipage', pages, text: serialized.text, truncated: serialized.truncated || pages.some(page=>page.truncated), warnings: [...state.warnings,...(serialized.omittedRows ? [`structured-rows-omitted:${serialized.omittedRows}`] : [])], capture: publicState(state) };
}

function publicState(state) {
  return {active:state.active,mode:state.mode,stopReason:state.stopReason,scrollCount:state.scrollCount,
    maxProgress:state.mode==='pagination'?state.caps.maxPages:state.caps.maxRows,
    progress: state.mode === 'pagination' ? state.pages.length : state.rows.length};
}

/**
 * Browser controller. Ordinary analysis never constructs this class. Capture is
 * opt-in, bounded and scroll-only except a user-picked Next control. Scrolling
 * may trigger page-initiated network requests; CaseLens performs no interception.
 */
export class CaptureSession {
  constructor(chromeApi, options) {
    this.chrome = chromeApi;
    this.options = options;
    this.state = createCaptureState();
    this.controller=new AbortController();
    this.scrollKey=crypto.randomUUID();
  }

  async update(state) {
    this.state = state;
    const capture = publicState(state);
    this.options.onProgress?.(capture);
    // Keep raw page text and rows in memory only; return them to the requesting panel.
  }

  async cancel() {
    await this.update(reduceCapture(this.state, { type: 'cancel' }));
    this.controller.abort(new Error('Capture cancelled'));
  }

  async operation(factory,{cancellable=true,timeout=this.options.operationTimeoutMs ?? 15000}={}){
    const signal=this.controller.signal;
    if(cancellable && signal.aborted)throw signal.reason;
    let timer, cancel;
    try {
      const limit=new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Error('Capture operation timed out')),timeout);
        if(cancellable){
          cancel=()=>reject(signal.reason);
          signal.addEventListener('abort',cancel,{once:true});
        }
      });
      return await Promise.race([Promise.resolve().then(factory),limit]);
    } finally {
      clearTimeout(timer);
      if(cancel)signal.removeEventListener('abort',cancel);
    }
  }

  execute(func, args = [], limits) {
    return this.operation(()=>this.chrome.scripting.executeScript({ target: { tabId: this.options.tabId }, func, args }),limits).then(items=>items[0]?.result);
  }

  async extract() {
    const results = await this.operation(()=>this.chrome.scripting.executeScript({ target: { tabId: this.options.tabId }, files: ['src/extract.iife.js'] }));
    return results[0]?.result;
  }

  waitForComplete() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.chrome.tabs.onUpdated.removeListener(listener); reject(new Error('navigation-timeout')); }, CAPTURE_CAPS.navigationTimeoutMs);
      const listener = (tabId, changeInfo) => {
        if (tabId !== this.options.tabId || changeInfo.status !== 'complete') return;
        clearTimeout(timer);
        this.chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      };
      this.chrome.tabs.onUpdated.addListener(listener);
    });
  }

  async start() {
    await this.update(reduceCapture(this.state, { type: 'start', mode: this.options.mode, tabId: this.options.tabId, url: this.options.url }));
    const onActivated = ({ tabId }) => { if (tabId !== this.options.tabId) void this.cancel().catch(()=>{}); };
    this.chrome.tabs.onActivated.addListener(onActivated);
    try {
      return this.options.mode === 'pagination' ? await this.runPagination() : await this.runInfiniteScroll();
    } catch (error) {
      if (this.controller.signal.aborted) return resultFor(this.state);
      if (this.state.active) await this.update(stop(this.state,'capture-failed'));
      throw error;
    } finally {
      this.chrome.tabs.onActivated.removeListener(onActivated);
    }
  }

  async runPagination() {
    while (this.state.active) {
      await this.update(reduceCapture(this.state, { type: 'tick', now: Date.now() }));
      if (!this.state.active) break;
      const extraction = await this.extract();
      await this.update(reduceCapture(this.state, { type: 'page', extraction, ...await identifyPage(extraction) }));
      if (!this.state.active) break;
      const next = await this.execute((pickedSelector) => {
        const picked = pickedSelector ? document.querySelector(pickedSelector) : null;
        const automatic = Array.from(document.querySelectorAll('a[rel]')).find((a) => a.rel.toLowerCase().split(/\s+/).includes('next'));
        const control = picked || automatic;
        if (!control) return null;
        const href = control.localName === 'a' && control.getAttribute('href') ? new URL(control.getAttribute('href'), location.href).href : null;
        return { href, kind: href ? 'anchor' : 'button', crossOrigin: href ? new URL(href).origin !== location.origin : false,
          disabled: control.disabled || control.hasAttribute('disabled') || control.getAttribute('aria-disabled') === 'true',
          forbiddenText: [control.id, control.getAttribute('class'), control.getAttribute('aria-label'), control.getAttribute('title'), control.textContent].filter(Boolean).join(' ') };
      }, [this.options.pickedSelector || null]);
      if (next) next.forbidden = forbidden(next.forbiddenText);
      if (next?.forbidden) { await this.update(stop(this.state, 'forbidden-control')); break; }
      await this.update(reduceCapture(this.state, { type: 'next', control: next }));
      if (!this.state.active) break;
      const completed = this.waitForComplete();
      completed.catch(() => {}); // Navigation can fail before awaiting the completion event.
      if (next.kind === 'anchor') await this.operation(()=>this.chrome.tabs.update(this.options.tabId, { url: next.href }));
      else if (this.options.pickedSelector) await this.execute((selector) => document.querySelector(selector)?.click(), [this.options.pickedSelector]);
      else { await this.update(stop(this.state, 'missing-next')); break; }
      await this.operation(()=>completed);
      if (!this.state.active) break;
      const tab = await this.operation(()=>this.chrome.tabs.get(this.options.tabId));
      if (!tab?.url || new URL(tab.url).origin !== new URL(this.options.url).origin) {
        await this.update(stop(this.state, 'cross-origin'));
        break;
      }
    }
    return resultFor(this.state);
  }

  async runInfiniteScroll() {
    // A fresh tab does not have the extractor bundle yet. Harvest the
    // initial DOM before the first scroll, then reuse the same isolated world.
    const baseline = await this.extract();
    if (!baseline) throw new Error('The page did not return an extraction result.');
    if (!this.state.active) return resultFor(this.state);
    this.state = {...this.state, pages:[baseline]};
    await this.execute((key) => {
      const scrollables = Array.from(document.querySelectorAll('*')).filter((el) => el.scrollHeight > el.clientHeight);
      globalThis.__caselensScroll = { key, x: scrollX, y: scrollY, ancestors: scrollables.map((el) => ({ el, left: el.scrollLeft, top: el.scrollTop })) };
    },[this.scrollKey]);
    const onUpdated = (tabId, changeInfo) => { if (tabId === this.options.tabId && changeInfo.url) void this.cancel().catch(()=>{}); };
    this.chrome.tabs.onUpdated.addListener(onUpdated);
    try {
      while (this.state.active) {
        await this.update(reduceCapture(this.state, { type: 'tick', now: Date.now() }));
        if (!this.state.active) break;
        const harvest = await this.execute(() => {
          const extraction = globalThis.CaseLens.extractPage(document, { url: location.href });
          const items = Array.from(document.querySelectorAll('main article, main li, [role="feed"] > *, [role="row"]'));
          const descriptors = items.map((el) => { const r = el.getBoundingClientRect(); return { text: (el.textContent || '').replace(/\s+/g, ' ').trim(), x: r.x, y: r.y, width: r.width, height: r.height }; });
          const last = items.at(-1);
          if (last) last.scrollIntoView({ block: 'end' }); else scrollTo(0, document.documentElement.scrollHeight);
          return { extraction, items: descriptors.length > 20 ? [...descriptors.slice(0, 10), ...descriptors.slice(-10)] : descriptors };
        });
        if (!this.state.active) break;
        const extraction = harvest.extraction;
        if (!this.state.pages.length) this.state = { ...this.state, pages: [extraction] };
        const rows = extraction.recordSets.flatMap((set) => set.rows.map((row) => ({ ...row, sourceUrl: extraction.url })));
        await this.update(reduceCapture(this.state, { type: 'scroll-sample', items: harvest.items, rows }));
        if (this.state.active) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    } finally {
      this.chrome.tabs.onUpdated.removeListener(onUpdated);
      await this.execute((key) => {
        const saved = globalThis.__caselensScroll;
        if(saved?.key!==key)return;
        if (saved) { scrollTo(saved.x, saved.y); for (const item of saved.ancestors) { item.el.scrollLeft = item.left; item.el.scrollTop = item.top; } }
        delete globalThis.__caselensScroll;
      },[this.scrollKey],{cancellable:false,timeout:500}).catch(()=>{}); // tab may have closed or navigated
    }
    return resultFor(this.state);
  }
}

export default reduceCapture;
