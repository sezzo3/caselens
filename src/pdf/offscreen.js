import * as packagedPdfjs from '../../vendor/pdfjs/pdf.mjs';
import { pdfItemsToLines } from './text.js';

const MAX_PAGES = 100;
const MAX_BLOCKS = 2_000;
const MAX_CHARS = 60_000;

function pdfTitle(url) {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '');
    return name || 'PDF document';
  } catch {
    return 'PDF document';
  }
}

/** Extract a direct PDF with packaged PDF.js; OCR and viewer-DOM scraping are never attempted. */
export async function extractPdf(url, pdfjs = packagedPdfjs, options = {}) {
  const maxChars = Number.isFinite(options.maxChars) ? Math.max(0, options.maxChars) : MAX_CHARS;
  let loadingTask;
  try {
    loadingTask = pdfjs.getDocument({ url, withCredentials: true, isEvalSupported: false });
    const pdf = await loadingTask.promise;
    const blocks = [];
    let text = '';
    let truncated = false;
    let omittedBlocks = 0;
    const pageCount = Math.min(pdf.numPages, MAX_PAGES);
    if (pdf.numPages > MAX_PAGES) truncated = true;

    for (let pageNumber = 1; pageNumber <= pageCount && !truncated; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const lines = pdfItemsToLines(content.items, pageNumber);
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
        page.cleanup();
      }
    }

    const warnings = [];
    if (!text) warnings.push('no-text-layer-ocr-not-supported');
    if (truncated) warnings.push('text-budget-reached');
    return {
      schemaVersion: 1, kind: 'pdf', url, canonicalUrl: url, title: pdfTitle(url), lang: '',
      siteName: null, author: null, publishedAt: null, modifiedAt: null, description: null,
      sourceType: 'other', image: null,
      metadata: { openGraph: {}, jsonLd: [], microdata: [] },
      analysisHints: { entities: [], events: [], claims: [] },
      blocks, tables: [], recordSets: [], text, truncated, omittedBlocks,
      extraction: { strategy: 'pdf', confidence: text ? 'high' : 'low', warnings },
    };
  } catch (error) {
    throw new Error(`PDF extraction failed: ${error?.message || 'unable to load document'}`, { cause: error });
  } finally {
    if (loadingTask) {
      try { await loadingTask.destroy(); } catch { /* extraction result/error is more useful than cleanup noise */ }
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
