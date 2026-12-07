// Extraction runs in the content-script ISOLATED world, main frame only.
// It reads cloned DOM and never injects extracted markup back into the page.
import Defuddle from 'defuddle';
import { Readability } from '@mozilla/readability';
import { EXTRACTION_LIMITS, validateExtraction } from './extract/contract.js';
import { selectMainContent } from './extract/main-content.js';
import { extractMetadata } from './extract/metadata.js';
import { stripBoilerplate } from './extract/boilerplate.js';
import { extractTables } from './extract/tables.js';
import { detectRecords } from './extract/records.js';
import { extractBlocks } from './extract/blocks.js';
import { serializeExtraction } from './extract/serialize.js';

/** Browser-entry orchestration; all parsers receive independent document clones. */
export function extractMainContent(document, options = {}) {
  return selectMainContent(document, {
    ...options,
    Defuddle: options.Defuddle === undefined ? Defuddle : options.Defuddle,
    Readability: options.Readability === undefined ? Readability : options.Readability,
  });
}

function resolveStructuredRoots(document, root, paths) {
  return paths.map((path) => {
    try { return root.querySelector(path) || document.querySelector(path); } catch { return null; }
  }).filter((element) => {
    for (let current = element; current?.nodeType === 1; current = current.parentElement) {
      if (current === root) return true;
    }
    return false;
  });
}

// A detached clone has no live computed styles. Remove hidden branches while
// there is still a direct pairing to their originals, before any parser runs.
function cloneVisibleDocument(document, styleOf, rectOf) {
  const clone = document.cloneNode(true);
  const originals = new WeakMap();
  if (document.body && clone.body) {
    const stack = [[document.body, clone.body]];
    while (stack.length) {
      const [original, copy] = stack.pop();
      originals.set(copy, original);
      let style;
      try { style = styleOf?.(original); }
      catch { /* use explicit markup when computed styles are unavailable */ }
      if (original.hasAttribute('hidden') || original.getAttribute('aria-hidden') === 'true'
        || /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(original.getAttribute('style') || '')
        || style?.display === 'none' || style?.visibility === 'hidden' || style?.contentVisibility === 'hidden') {
        if (copy === clone.body) copy.replaceChildren();
        else copy.remove();
        continue;
      }
      const children = Array.from(copy.children);
      Array.from(original.children).forEach((child, index) => stack.push([child, children[index]]));
    }
  }
  return {clone,
    styleOf: node => { const original = originals.get(node); return original && styleOf?.(original); },
    rectOf: node => { const original = originals.get(node); return original && rectOf?.(original); },
  };
}

/** Complete, no-network page extraction with one shared serialization budget. */
export function extractPage(document, options = {}) {
  const url = options.url || document.location?.href || 'https://example.invalid/';
  const styleOf = options.styleOf || document.defaultView?.getComputedStyle?.bind(document.defaultView);
  const metadataWarnings=[];
  const metadata = extractMetadata(document, { ...options, styleOf, url, onWarning:warning=>metadataWarnings.push(warning) });
  // Clean parser input too: parser normalization can otherwise erase the very
  // class/ARIA markers that identify a paywall or consent overlay.
  const preparedContext = cloneVisibleDocument(document, styleOf, options.rectOf || (element => element.getBoundingClientRect?.()));
  const prepared = preparedContext.clone;
  const preparedRoot = prepared.querySelector('main, article, [role="main"]') || prepared.body || prepared.documentElement;
  stripBoilerplate(preparedRoot, {
    document: prepared, styleOf: preparedContext.styleOf, rectOf: preparedContext.rectOf, sourceType: metadata.sourceType,
  });
  let selected = extractMainContent(prepared, { ...options, styleOf: preparedContext.styleOf, rectOf: preparedContext.rectOf });
  if (!selected) {
    const clone = prepared;
    selected = { root: clone.body || clone.documentElement, strategy: 'density', confidence: 'low', warnings: ['empty-main-content-fallback'], qualityOptions: preparedContext };
  }
  const selectedRoot = selected.root.getRootNode?.();
  const selectedDocument = selectedRoot?.nodeType === 9 ? selectedRoot : selected.root.ownerDocument;
  const cleaned = stripBoilerplate(selected.root, {
    document: selectedDocument,
    ...selected.qualityOptions,
    sourceType: metadata.sourceType,
  });
  const root = cleaned.root;
  const cleanRoot = root.getRootNode?.();
  const cleanDocument = cleanRoot?.nodeType === 9 ? cleanRoot : root.ownerDocument;
  const tableResult = extractTables(cleanDocument, { root, fallback:false, styleOf: selected.qualityOptions.styleOf, textBudget: EXTRACTION_LIMITS.maxTextChars });
  const recordResult = detectRecords(cleanDocument, { root, ...selected.qualityOptions, url });
  const structuredRoots = resolveStructuredRoots(cleanDocument, root, [
    ...tableResult.tables.map((table) => table.path),
  ]).concat(recordResult.itemRoots);
  const blocks = extractBlocks(root, { url, styleOf: selected.qualityOptions.styleOf, exclude: structuredRoots });
  const serialized = serializeExtraction({ blocks, tables: tableResult.tables, recordSets: recordResult.recordSets }, { maxChars: EXTRACTION_LIMITS.maxTextChars });
  const warnings = Array.from(new Set([
    ...(selected.warnings || []), ...metadataWarnings, ...tableResult.warnings, ...recordResult.warnings,
    ...(serialized.truncated ? ['text-budget-reached'] : []),
    ...(serialized.omittedRows || tableResult.omittedRows ? [`structured-rows-omitted:${serialized.omittedRows + tableResult.omittedRows}`] : []),
  ]));
  return {
    schemaVersion: 1,
    kind: 'html',
    ...metadata,
    blocks: serialized.blocks,
    tables: serialized.tables,
    recordSets: serialized.recordSets,
    text: serialized.text,
    truncated: serialized.truncated || tableResult.truncated || warnings.some(w=>/row-limit|column-limit|table-limit|structured-value-limit|structured-metadata-limit/.test(w)),
    omittedBlocks: serialized.omittedBlocks,
    extraction: { strategy: selected.strategy, confidence: selected.confidence, warnings },
  };
}

export { Defuddle, Readability, EXTRACTION_LIMITS, validateExtraction, selectMainContent };
export { routeExtraction, tabUrlError } from './pdf/router.js';
// Keep Phase 2 modules in the packaged runtime; no remote imports or CDN code.
export { chat, resolveProvider, resolveProviderEndpoint } from './providers.js';
export { ANALYSIS_LIMITS, MAX_RAW_RESPONSE_BYTES, validateAnalysis } from './schema.js';
export { SYSTEM_PROMPT, buildAnalysisPrompt } from './prompts.js';
