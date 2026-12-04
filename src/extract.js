// Extraction runs in the content-script ISOLATED world, main frame only.
// It reads cloned DOM and never injects extracted markup back into the page.
import Defuddle from 'defuddle';
import { Readability } from '@mozilla/readability';
import { EXTRACTION_LIMITS, validateExtraction } from './extract/contract.js';
import { selectMainContent } from './extract/main-content.js';

/** Browser-entry orchestration; all parsers receive independent document clones. */
export function extractMainContent(document, options = {}) {
  return selectMainContent(document, {
    ...options,
    Defuddle: options.Defuddle || Defuddle,
    Readability: options.Readability || Readability,
  });
}

export { Defuddle, Readability, EXTRACTION_LIMITS, validateExtraction, selectMainContent };
