export const EXTRACTION_LIMITS = Object.freeze({
  maxTextChars: 60_000,
  maxBlocks: 2_000,
  maxTables: 50,
  maxRecordSets: 5,
  maxNodes: 50_000,
  maxDepth: 100,
  maxWallTimeMs: 5_000,
});

const BLOCK_TYPES = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'quote', 'code', 'caption', 'time', 'dt', 'dd']);
const SOURCE_TYPES = new Set(['news', 'wiki', 'forum', 'social', 'gov', 'blog', 'other']);
const STRATEGIES = new Set(['semantic', 'defuddle', 'readability', 'density', 'pdf']);
const CONFIDENCE = new Set(['high', 'medium', 'low']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isString = (value) => typeof value === 'string';
const nullableString = (value) => value === null || isString(value);
const isHttpUrl = (value) => {
  if (!isString(value)) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
};

/** Validate the shared PageExtraction boundary without trusting page data. */
export function validateExtraction(value) {
  if (!isObject(value) || value.schemaVersion !== 1 || value.kind !== 'html') return false;
  if (!isHttpUrl(value.url) || (value.canonicalUrl !== null && !isHttpUrl(value.canonicalUrl))) return false;
  if (!isString(value.title) || !isString(value.lang) || !nullableString(value.siteName) || !nullableString(value.author)) return false;
  if (!nullableString(value.publishedAt) || !nullableString(value.modifiedAt) || !nullableString(value.description)) return false;
  if (!SOURCE_TYPES.has(value.sourceType)) return false;
  if (value.image !== null) {
    if (!isObject(value.image) || !isHttpUrl(value.image.url) || !isString(value.image.alt)) return false;
  }
  if (!isObject(value.metadata) || !isObject(value.metadata.openGraph) || !Array.isArray(value.metadata.jsonLd) || !Array.isArray(value.metadata.microdata)) return false;
  if (!isObject(value.analysisHints) || !Array.isArray(value.analysisHints.entities) || !Array.isArray(value.analysisHints.events) || !Array.isArray(value.analysisHints.claims)) return false;
  if (!Array.isArray(value.blocks) || value.blocks.length > EXTRACTION_LIMITS.maxBlocks) return false;
  for (const block of value.blocks) {
    if (!isObject(block) || !isString(block.id) || !BLOCK_TYPES.has(block.type) || !isString(block.text)) return false;
    if (!isString(block.path) || !isHttpUrl(block.sourceUrl) || !(block.pageNumber === null || Number.isInteger(block.pageNumber))) return false;
  }
  if (!Array.isArray(value.tables) || value.tables.length > EXTRACTION_LIMITS.maxTables) return false;
  if (!Array.isArray(value.recordSets) || value.recordSets.length > EXTRACTION_LIMITS.maxRecordSets) return false;
  if (!isString(value.text) || value.text.length > EXTRACTION_LIMITS.maxTextChars) return false;
  if (typeof value.truncated !== 'boolean' || !Number.isInteger(value.omittedBlocks) || value.omittedBlocks < 0) return false;
  if (!isObject(value.extraction) || !STRATEGIES.has(value.extraction.strategy) || !CONFIDENCE.has(value.extraction.confidence)) return false;
  if (!Array.isArray(value.extraction.warnings) || value.extraction.warnings.some((warning) => !isString(warning))) return false;
  return true;
}

export default validateExtraction;
