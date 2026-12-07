export const EXTRACTION_LIMITS = Object.freeze({
  maxTextChars: 60_000,
  maxBlocks: 2_000,
  maxTables: 50,
  maxRecordSets: 5,
  maxNodes: 50_000,
  maxDepth: 100,
  maxWallTimeMs: 5_000,
  maxMetadataValueChars: 2_000,
});

const BLOCK_TYPES = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'quote', 'code', 'caption', 'time', 'dt', 'dd']);
const SOURCE_TYPES = new Set(['news', 'wiki', 'forum', 'social', 'gov', 'blog', 'other']);
const STRATEGIES = new Set(['semantic', 'defuddle', 'readability', 'density', 'pdf']);
const CONFIDENCE = new Set(['high', 'medium', 'low']);
const HINT_SOURCES = new Set(['json-ld', 'microdata']);
const ENTITY_TYPES = new Set(['Person', 'Organization', 'Place', 'Product']);
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const ASSET_KEYS = new Set(['image', 'imageurl', 'src', 'srcset', 'thumbnailurl', 'contenturl', 'embedurl', 'logo', 'favicon', 'associatedmedia', 'audio', 'video']);
const KNOWN_META = new Set(['og:title', 'og:site_name', 'og:description', 'og:image', 'og:image:alt', 'og:url', 'og:type', 'og:locale', 'article:published_time', 'article:modified_time', 'article:author']);

const TOP_KEYS = ['schemaVersion', 'kind', 'url', 'canonicalUrl', 'title', 'lang', 'siteName', 'author', 'publishedAt', 'modifiedAt', 'description', 'sourceType', 'image', 'metadata', 'analysisHints', 'blocks', 'tables', 'recordSets', 'text', 'truncated', 'omittedBlocks', 'extraction'];

function isObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactKeys(value, allowed, required = allowed) {
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  return keys.every((key) => allowed.includes(key) && !DANGEROUS_KEYS.has(key))
    && required.every((key) => Object.hasOwn(value, key));
}

function boundedString(value, max = EXTRACTION_LIMITS.maxMetadataValueChars) {
  return typeof value === 'string' && value.length <= max;
}

function nullableString(value) {
  return value === null || boundedString(value);
}

function isHttpUrl(value, max = 2_048) {
  if (!boundedString(value, max)) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function isSourceUrl(value) {
  if (isHttpUrl(value,8192)) return true;
  return boundedString(value,8192) && /^file:\/\/\//i.test(value);
}

function safeRaw(value, state = { nodes: 0 }, depth = 0) {
  state.nodes += 1;
  if (state.nodes > 10_000 || depth > 20) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return boundedString(value);
  if (Array.isArray(value)) return value.length <= 500 && value.every((item) => safeRaw(item, state, depth + 1));
  if (!isObject(value)) return false;
  const entries = Object.entries(value);
  if (entries.length > 100) return false;
  return entries.every(([key, item]) => !DANGEROUS_KEYS.has(key)
    && !ASSET_KEYS.has(key.toLowerCase().replace(/[_-]/g, ''))
    && boundedString(key, 200)
    && safeRaw(item, state, depth + 1));
}

function validNestedHint(value) {
  if (value === null) return true;
  return exactKeys(value, ['type', 'name'], [])
    && (value.type === undefined || boundedString(value.type))
    && (value.name === undefined || boundedString(value.name));
}

function validHints(hints) {
  if (!exactKeys(hints, ['entities', 'events', 'claims'])) return false;
  const { entities, events, claims } = hints;
  if (!Array.isArray(entities) || entities.length > 100 || !Array.isArray(events) || events.length > 50 || !Array.isArray(claims) || claims.length > 50) return false;
  if (!entities.every((hint) => exactKeys(hint, ['type', 'name', 'source'])
    && ENTITY_TYPES.has(hint.type) && boundedString(hint.name) && HINT_SOURCES.has(hint.source))) return false;
  if (!events.every((hint) => exactKeys(hint, ['type', 'name', 'startDate', 'location', 'organizer', 'source'])
    && hint.type === 'Event' && boundedString(hint.name) && boundedString(hint.startDate)
    && validNestedHint(hint.location) && validNestedHint(hint.organizer) && HINT_SOURCES.has(hint.source))) return false;
  return claims.every((hint) => exactKeys(hint, ['type', 'claimReviewed', 'author', 'reviewRating', 'source'])
    && hint.type === 'ClaimReview' && boundedString(hint.claimReviewed) && boundedString(hint.author)
    && safeRaw(hint.reviewRating) && HINT_SOURCES.has(hint.source));
}

function validMetadata(metadata) {
  if (!exactKeys(metadata, ['openGraph', 'jsonLd', 'microdata'])) return false;
  if (!isObject(metadata.openGraph)) return false;
  const ogEntries = Object.entries(metadata.openGraph);
  if (ogEntries.length > 50 || !ogEntries.every(([key, value]) => KNOWN_META.has(key) && boundedString(value))) return false;
  if (!Array.isArray(metadata.jsonLd) || metadata.jsonLd.length > 500 || !metadata.jsonLd.every((node) => isObject(node) && safeRaw(node))) return false;
  if (!Array.isArray(metadata.microdata) || metadata.microdata.length > 500) return false;
  return metadata.microdata.every((item) => exactKeys(item, ['type', 'properties'])
    && boundedString(item.type) && isObject(item.properties) && Object.keys(item.properties).length <= 20
    && safeRaw(item.properties));
}

function validTables(tables) {
  if (!Array.isArray(tables) || tables.length > EXTRACTION_LIMITS.maxTables) return false;
  return tables.every((table) => {
    if (!exactKeys(table, ['id', 'caption', 'path', 'columns', 'rows'])) return false;
    if (!boundedString(table.id) || !boundedString(table.caption) || !boundedString(table.path)) return false;
    if (!Array.isArray(table.columns) || table.columns.length > 100 || !table.columns.every((column) => boundedString(column, 200))) return false;
    if (!Array.isArray(table.rows) || table.rows.length > 500) return false;
    return table.rows.every((row) => isObject(row) && Object.keys(row).length <= 100 && safeRaw(row));
  });
}

function validRecordSets(recordSets) {
  if (!Array.isArray(recordSets) || recordSets.length > EXTRACTION_LIMITS.maxRecordSets) return false;
  return recordSets.every((set) => {
    if (!exactKeys(set, ['id', 'path', 'itemCount', 'columns', 'rows'])) return false;
    if (!boundedString(set.id) || !boundedString(set.path) || !Number.isSafeInteger(set.itemCount) || set.itemCount < 0) return false;
    if (!Array.isArray(set.columns) || set.columns.length > 50 || !set.columns.every((column) => boundedString(column, 200))) return false;
    return Array.isArray(set.rows) && set.rows.length <= 500 && set.rows.length <= set.itemCount && set.rows.every((row) => isObject(row) && Object.keys(row).length <= 50 && safeRaw(row));
  });
}

/** Validate the strict, resource-bounded PageExtraction serialization boundary. */
export function validateExtraction(value) {
  if (!exactKeys(value, TOP_KEYS) || value.schemaVersion !== 1 || !['html', 'pdf'].includes(value.kind)) return false;
  if (!isSourceUrl(value.url) || (value.canonicalUrl !== null && !isHttpUrl(value.canonicalUrl, 8192))) return false;
  if (!boundedString(value.title) || !boundedString(value.lang, 100) || !nullableString(value.siteName) || !nullableString(value.author)) return false;
  if (!nullableString(value.publishedAt) || !nullableString(value.modifiedAt) || !nullableString(value.description)) return false;
  if (!SOURCE_TYPES.has(value.sourceType)) return false;
  if (value.image !== null && (!exactKeys(value.image, ['url', 'alt']) || !isHttpUrl(value.image.url) || !boundedString(value.image.alt))) return false;
  if (!validMetadata(value.metadata) || !validHints(value.analysisHints)) return false;
  if (!Array.isArray(value.blocks) || value.blocks.length > EXTRACTION_LIMITS.maxBlocks) return false;
  for (const block of value.blocks) {
    if (!exactKeys(block, ['id', 'type', 'text', 'path', 'sourceUrl', 'pageNumber'])) return false;
    if (!boundedString(block.id, 100) || !BLOCK_TYPES.has(block.type) || !boundedString(block.text, EXTRACTION_LIMITS.maxTextChars)) return false;
    if (!boundedString(block.path, 2_000) || !isSourceUrl(block.sourceUrl)) return false;
    if (!(block.pageNumber === null || (Number.isInteger(block.pageNumber) && block.pageNumber > 0 && block.pageNumber <= 100))) return false;
  }
  if (!validTables(value.tables) || !validRecordSets(value.recordSets)) return false;
  if (!boundedString(value.text, EXTRACTION_LIMITS.maxTextChars)) return false;
  if (typeof value.truncated !== 'boolean' || !Number.isInteger(value.omittedBlocks) || value.omittedBlocks < 0 || !Number.isSafeInteger(value.omittedBlocks)) return false;
  if (!exactKeys(value.extraction, ['strategy', 'confidence', 'warnings']) || !STRATEGIES.has(value.extraction.strategy) || !CONFIDENCE.has(value.extraction.confidence)) return false;
  return Array.isArray(value.extraction.warnings) && value.extraction.warnings.length <= 50
    && value.extraction.warnings.every((warning) => boundedString(warning, 500));
}

export default validateExtraction;
