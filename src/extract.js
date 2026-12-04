import { Defuddle } from 'defuddle';
import { Readability } from '@mozilla/readability';
import { EXTRACTION_LIMITS, validateExtraction } from './extract/contract.js';

// Browser entry: Task 1.3 adds extraction orchestration on cloned documents.
// Keeping dependencies here makes the packaged, offline runtime explicit.
export { Defuddle, Readability, EXTRACTION_LIMITS, validateExtraction };
