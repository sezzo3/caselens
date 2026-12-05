export const MAX_RAW_RESPONSE_BYTES = 256 * 1024;

export const ANALYSIS_LIMITS = Object.freeze({
  entities: 200, relations: 300, events: 200, claims: 300,
  stringChars: 500, aliases: 5, evidenceItems: 3,
});

const ENTITY_TYPES = new Set(['person', 'org', 'place', 'event', 'document', 'product', 'other']);
const RELATION_KINDS = new Set(['legal', 'family', 'financial', 'communication', 'membership', 'location', 'other']);
const STANCES = new Set(['support', 'contradict', 'allege', 'neutral']);
const DATE_PRECISIONS = new Set(['day', 'month', 'year', 'unknown']);
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const encoder = new TextEncoder();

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

function boundedString(value, nonempty = false) {
  return typeof value === 'string' && value.length <= ANALYSIS_LIMITS.stringChars
    && (!nonempty || value.length > 0);
}

function confidence(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function blockLookup(extraction) {
  const blocks = Array.isArray(extraction) ? extraction : extraction?.blocks;
  if (!Array.isArray(blocks)) return null;
  const lookup = new Map();
  for (const block of blocks) {
    if (!isObject(block) || !boundedString(block.id, true) || typeof block.text !== 'string') return null;
    lookup.set(block.id, block.text);
  }
  return lookup;
}

function validEvidence(value, blocks, withNote = false) {
  if (!Array.isArray(value) || value.length < 1 || value.length > ANALYSIS_LIMITS.evidenceItems) return false;
  const keys = withNote ? ['block_id', 'quote', 'note'] : ['block_id', 'quote'];
  return value.every((anchor) => exactKeys(anchor, keys)
    && boundedString(anchor.block_id, true) && boundedString(anchor.quote, true)
    && (!withNote || boundedString(anchor.note))
    && blocks.has(anchor.block_id) && blocks.get(anchor.block_id).includes(anchor.quote));
}

function leapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function validDate(date, precision) {
  if (!DATE_PRECISIONS.has(precision)) return false;
  if (precision === 'unknown') return date === '';
  if (precision === 'year') return /^\d{4}$/.test(date);
  if (precision === 'month') {
    const match = /^(\d{4})-(\d{2})$/.exec(date);
    return match !== null && Number(match[2]) >= 1 && Number(match[2]) <= 12;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const days = [31, leapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

function parseInput(json) {
  if (typeof json !== 'string') return json;
  if (encoder.encode(json).byteLength > MAX_RAW_RESPONSE_BYTES) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Validate model-only analysis JSON against strict allowlists and PageExtraction
 * blocks. page_facts is deliberately absent: the SW constructs it from metadata.
 */
export function validateAnalysis(json, extraction) {
  try {
    const value = parseInput(json);
    if (!exactKeys(value, ['entities', 'relations', 'events', 'claims'])) return false;
    const blocks = blockLookup(extraction);
    if (!blocks) return false;
    for (const [key, limit] of [
      ['entities', ANALYSIS_LIMITS.entities], ['relations', ANALYSIS_LIMITS.relations],
      ['events', ANALYSIS_LIMITS.events], ['claims', ANALYSIS_LIMITS.claims],
    ]) {
      if (!Array.isArray(value[key]) || value[key].length > limit) return false;
    }

    const ids = new Set();
    const entityIds = new Set();
    const addId = (id) => {
      if (!boundedString(id, true) || ids.has(id)) return false;
      ids.add(id);
      return true;
    };

    for (const entity of value.entities) {
      if (!exactKeys(entity, ['id', 'name', 'type', 'aliases', 'confidence', 'mentions', 'evidence_spans'])
        || !addId(entity.id) || !boundedString(entity.name, true) || !ENTITY_TYPES.has(entity.type)
        || !confidence(entity.confidence) || !Number.isInteger(entity.mentions) || entity.mentions < 0
        || !Array.isArray(entity.aliases) || entity.aliases.length > ANALYSIS_LIMITS.aliases
        || !entity.aliases.every((alias) => boundedString(alias, true))
        || !validEvidence(entity.evidence_spans, blocks, true)) return false;
      entityIds.add(entity.id);
    }

    for (const relation of value.relations) {
      if (!exactKeys(relation, ['source', 'target', 'label', 'kind', 'confidence', 'evidence'])
        || !entityIds.has(relation.source) || !entityIds.has(relation.target)
        || !boundedString(relation.label, true) || !RELATION_KINDS.has(relation.kind)
        || !confidence(relation.confidence) || !validEvidence(relation.evidence, blocks)) return false;
    }

    for (const event of value.events) {
      if (!exactKeys(event, ['id', 'date', 'date_precision', 'description', 'entities', 'confidence', 'evidence'])
        || !addId(event.id) || !validDate(event.date, event.date_precision)
        || !boundedString(event.description, true) || !confidence(event.confidence)
        || !Array.isArray(event.entities) || event.entities.length > ANALYSIS_LIMITS.entities
        || !event.entities.every((id) => entityIds.has(id))
        || !validEvidence(event.evidence, blocks)) return false;
    }

    for (const claim of value.claims) {
      if (!exactKeys(claim, ['id', 'statement', 'made_by', 'about', 'stance', 'confidence', 'evidence'])
        || !addId(claim.id) || !boundedString(claim.statement, true)
        || !entityIds.has(claim.made_by) || !entityIds.has(claim.about)
        || !STANCES.has(claim.stance) || !confidence(claim.confidence)
        || !validEvidence(claim.evidence, blocks)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export default validateAnalysis;
