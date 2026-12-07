import * as packagedPdfjs from '../../vendor/pdfjs/pdf.mjs';
import { splitEvidence } from '../extract/serialize.js';
import { pdfItemsToLines } from './text.js';

const MAX_PAGES = 100;
const MAX_BLOCKS = 2_000;
const MAX_CHARS = 60_000;
const MAX_BYTES = 40 * 1024 * 1024;

function pdfTitle(url) {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '');
    return (name || 'PDF document').slice(0,1800).replace(/[\uD800-\uDBFF]$/u,'');
  } catch {
    return 'PDF document';
  }
}

/** Extract a direct PDF with packaged PDF.js; OCR and viewer-DOM scraping are never attempted. */
export async function extractPdf(url, pdfjs = packagedPdfjs, options = {}) {
  const maxChars = Number.isFinite(options.maxChars) ? Math.max(0, options.maxChars) : MAX_CHARS;
  const maxBytes=options.maxBytes ?? MAX_BYTES;
  const timeout=options.timeoutMs ?? 25000;
  let loadingTask, timer, rejectLimit, limitError;
  const limit=new Promise((_,reject)=>{
    rejectLimit=message=>{limitError ||= new Error(message);reject(limitError);};
    timer=setTimeout(()=>rejectLimit('PDF extraction exceeded the time limit'),timeout);
  });
  try {
    loadingTask = pdfjs.getDocument({ url, withCredentials: true, isEvalSupported: false });
    loadingTask.onProgress=({loaded,total})=>{
      if(loaded>maxBytes || total>maxBytes)rejectLimit('PDF exceeds the download limit');
    };
    const pdf = await Promise.race([loadingTask.promise,limit]);
    // PDF.js can expose the advertised length separately from its callbacks.
    // Do not wait for a range-loaded document to download solely for this check.
    const downloadInfo = pdf.getDownloadInfo?.();
    if(downloadInfo) void downloadInfo.then(({length})=>{
      if(length>maxBytes)rejectLimit('PDF exceeds the download limit');
    }).catch(()=>{});
    const blocks = [];
    let text = '';
    let truncated = false;
    let omittedBlocks = 0;
    const pageCount = Math.min(pdf.numPages, MAX_PAGES);
    const cappedPages = pdf.numPages > MAX_PAGES;
    let lastPageRead = 0;

    for (let pageNumber = 1; pageNumber <= pageCount && !truncated; pageNumber += 1) {
      const page = await Promise.race([pdf.getPage(pageNumber),limit]);
      lastPageRead=pageNumber;
      try {
        const content = await Promise.race([page.getTextContent(),limit]);
        const lines = pdfItemsToLines(content.items, pageNumber)
          .flatMap(line=>splitEvidence(line.text).map(text=>({...line,text})));
        for (let index = 0; index < lines.length; index += 1) {
          if (blocks.length >= MAX_BLOCKS) {
            truncated = true;
            omittedBlocks += lines.length - index;
            break;
          }
          const line = lines[index];
          const id = `b${blocks.length}`;
          const serialized = `[${id}|p|page[${pageNumber}]] ${line.text}\n`;
          if (text.length + serialized.length > maxChars) {
            truncated = true;
            omittedBlocks += lines.length - index;
            break;
          }
          blocks.push({ id, type: 'p', text: line.text, path: `page[${pageNumber}]`, sourceUrl: url, pageNumber });
          text += serialized;
        }
      } finally {
        try { page.cleanup(); } catch { /* preserve readable pages */ }
      }
    }

    await Promise.resolve(); // let already-available download metadata settle
    if(limitError)throw limitError;
    const warnings = [];
    if (!text) warnings.push(truncated ? 'pdf-text-exceeds-extraction-budget' : 'no-text-layer-ocr-not-supported');
    if (truncated) warnings.push('text-budget-reached');
    if (cappedPages) warnings.push('pdf-page-limit-reached');
    if(pdf.numPages>lastPageRead) warnings.push(`pdf-pages-not-read:${pdf.numPages-lastPageRead}`);
    return {
      schemaVersion: 1, kind: 'pdf', url, canonicalUrl: url, title: pdfTitle(url), lang: '',
      siteName: null, author: null, publishedAt: null, modifiedAt: null, description: null,
      sourceType: 'other', image: null,
      metadata: { openGraph: {}, jsonLd: [], microdata: [] },
      analysisHints: { entities: [], events: [], claims: [] },
      blocks, tables: [], recordSets: [], text, truncated: truncated || cappedPages, omittedBlocks,
      extraction: { strategy: 'pdf', confidence: text ? 'high' : 'low', warnings },
    };
  } catch (error) {
    throw new Error(`PDF extraction failed: ${error?.message || 'unable to load document'}`, { cause: error });
  } finally {
    clearTimeout(timer);
    if (loadingTask) {
      let cleanup;
      try {
        await Promise.race([
          loadingTask.destroy(),
          new Promise(resolve=>{cleanup=setTimeout(resolve,250);}),
        ]);
      } catch { /* extraction result/error is more useful than cleanup noise */ }
      finally { clearTimeout(cleanup); }
    }
  }
}

if (globalThis.chrome?.runtime?.getURL) {
  packagedPdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.mjs');
}

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.target !== 'pdf-offscreen' || message?.type !== 'EXTRACT_PDF') return false;
    if (typeof message.url !== 'string' || !/^(?:https?|file):/i.test(message.url)) {
      sendResponse({ ok: false, error: 'PDF extraction requires an HTTP(S) or accessible file URL' });
      return false;
    }
    extractPdf(message.url)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  });
}
