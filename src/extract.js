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

/** Complete, no-network page extraction with one shared serialization budget. */
export function extractPage(document, options = {}) {
  const url = options.url || document.location?.href || 'https://example.invalid/';
  const metadata = extractMetadata(document, { ...options, url });
  // Clean parser input too: parser normalization can otherwise erase the very
  // class/ARIA markers that identify a paywall or consent overlay.
  const prepared = document.cloneNode(true);
  const preparedRoot = prepared.querySelector('main, article, [role="main"]') || prepared.body || prepared.documentElement;
  stripBoilerplate(preparedRoot, {
    document: prepared, originalDocument: document,
    styleOf: options.styleOf, rectOf: options.rectOf, sourceType: metadata.sourceType,
  });
  let selected = extractMainContent(prepared, options);
  if (!selected) {
    const clone = document.cloneNode(true);
    selected = { root: clone.body || clone.documentElement, strategy: 'density', confidence: 'low', warnings: ['empty-main-content-fallback'] };
  }
  const selectedRoot = selected.root.getRootNode?.();
  const selectedDocument = selectedRoot?.nodeType === 9 ? selectedRoot : selected.root.ownerDocument;
  const cleaned = stripBoilerplate(selected.root, {
    document: selectedDocument,
    originalDocument: prepared,
    styleOf: options.styleOf,
    rectOf: options.rectOf,
    sourceType: metadata.sourceType,
  });
  const root = cleaned.root;
  const cleanRoot = root.getRootNode?.();
  const cleanDocument = cleanRoot?.nodeType === 9 ? cleanRoot : root.ownerDocument;
  const tableResult = extractTables(cleanDocument, { root, styleOf: options.styleOf, textBudget: EXTRACTION_LIMITS.maxTextChars });
  const recordResult = detectRecords(cleanDocument, { root, styleOf: options.styleOf, rectOf: options.rectOf, url });
  const structuredRoots = resolveStructuredRoots(cleanDocument, root, [
    ...tableResult.tables.map((table) => table.path),
    ...recordResult.recordSets.map((set) => set.path),
  ]);
  const blocks = extractBlocks(root, { url, styleOf: options.styleOf, exclude: structuredRoots });
  const serialized = serializeExtraction({ blocks, tables: tableResult.tables, recordSets: recordResult.recordSets }, { maxChars: EXTRACTION_LIMITS.maxTextChars });
  const warnings = Array.from(new Set([
    ...(selected.warnings || []), ...tableResult.warnings, ...recordResult.warnings,
    ...(serialized.truncated ? ['text-budget-reached'] : []),
  ]));
  return {
    schemaVersion: 1,
    kind: 'html',
    ...metadata,
    blocks,
    tables: serialized.tables,
    recordSets: serialized.recordSets,
    text: serialized.text,
    truncated: serialized.truncated,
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
