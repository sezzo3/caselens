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
    && boundedString(anchor.block_id, true) && boundedString(anchor.quote, true) && anchor.quote.trim().length > 0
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
export function validateAnalysis(json, extraction, onFailure) {
  function fail(reason) { onFailure?.(reason); return false; }
  try {
    const value = parseInput(json);
    if (!exactKeys(value, ['entities', 'relations', 'events', 'claims'])) return fail('Expected exactly four top-level arrays: entities, relations, events, claims.');
    const blocks = blockLookup(extraction);
    if (!blocks) return fail('The source block list is unavailable.');
    for (const [key, limit] of [
      ['entities', ANALYSIS_LIMITS.entities], ['relations', ANALYSIS_LIMITS.relations],
      ['events', ANALYSIS_LIMITS.events], ['claims', ANALYSIS_LIMITS.claims],
    ]) {
      if (!Array.isArray(value[key]) || value[key].length > limit) return fail(`${key} must be an array with at most ${limit} items.`);
    }

    const ids = new Set();
    const entityIds = new Set();
    const addId = (id) => {
      if (!boundedString(id, true) || ids.has(id)) return false;
      ids.add(id);
      return true;
    };

    for (const [index, entity] of value.entities.entries()) {
      if (!exactKeys(entity, ['id', 'name', 'type', 'aliases', 'confidence', 'mentions', 'evidence_spans'])
        || !addId(entity.id) || !boundedString(entity.name, true) || !ENTITY_TYPES.has(entity.type)
        || !confidence(entity.confidence) || !Number.isInteger(entity.mentions) || entity.mentions < 0
        || !Array.isArray(entity.aliases) || entity.aliases.length > ANALYSIS_LIMITS.aliases
        || !entity.aliases.every((alias) => boundedString(alias, true))
        ) return fail(`entities[${index}] has invalid fields, values, or entity references.`);
      if (!validEvidence(entity.evidence_spans, blocks, true)) return fail(`entities[${index}].evidence_spans must cite 1–3 exact quotes from the named source blocks and include a note string on each anchor.`);
      entityIds.add(entity.id);
    }

    for (const [index, relation] of value.relations.entries()) {
      if (!exactKeys(relation, ['source', 'target', 'label', 'kind', 'confidence', 'evidence'])
        || !entityIds.has(relation.source) || !entityIds.has(relation.target)
        || !boundedString(relation.label, true) || !RELATION_KINDS.has(relation.kind)
        || !confidence(relation.confidence) ) return fail(`relations[${index}] has invalid fields, values, or entity references.`);
      if (!validEvidence(relation.evidence, blocks)) return fail(`relations[${index}].evidence must cite 1–3 exact quotes from the named source blocks.`);
    }

    for (const [index, event] of value.events.entries()) {
      if (!exactKeys(event, ['id', 'date', 'date_precision', 'description', 'entities', 'confidence', 'evidence'])
        || !addId(event.id) || !validDate(event.date, event.date_precision)
        || !boundedString(event.description, true) || !confidence(event.confidence)
        || !Array.isArray(event.entities) || event.entities.length > ANALYSIS_LIMITS.entities
        || !event.entities.every((id) => entityIds.has(id))
        ) return fail(`events[${index}] has invalid fields, values, or entity references.`);
      if (!validEvidence(event.evidence, blocks)) return fail(`events[${index}].evidence must cite 1–3 exact quotes from the named source blocks.`);
    }

    for (const [index, claim] of value.claims.entries()) {
      if (!exactKeys(claim, ['id', 'statement', 'made_by', 'about', 'stance', 'confidence', 'evidence'])
        || !addId(claim.id) || !boundedString(claim.statement, true)
        || (claim.made_by !== null && !entityIds.has(claim.made_by)) || (claim.about !== null && !entityIds.has(claim.about))
        || !STANCES.has(claim.stance) || !confidence(claim.confidence)
        ) return fail(`claims[${index}] has invalid fields, values, or entity references.`);
      if (!validEvidence(claim.evidence, blocks)) return fail(`claims[${index}].evidence must cite 1–3 exact quotes from the named source blocks.`);
    }
    return true;
  } catch {
    return fail('Analysis could not be validated.');
  }
}


function foldTypography(source) {
  let text = '';
  const offsets = [];
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const folded = /\s/.test(char) ? ' '
      : /[‘’]/.test(char) ? "'"
        : /[“”]/.test(char) ? '"'
          : /[–—]/.test(char) ? '-' : char;
    if (folded === ' ' && text.endsWith(' ')) {
      offsets.at(-1).end = i + 1;
      continue;
    }
    text += folded;
    offsets.push({ start: i, end: i + 1 });
  }
  return { text, offsets };
}

function typographyMatch(blocks, quote) {
  const wanted = foldTypography(quote).text.trim();
  if (wanted.length < 12) return null;
  let result = null;
  for (const [blockId, source] of blocks) {
    const folded = foldTypography(source);
    const at = folded.text.indexOf(wanted);
    if (at < 0) continue;
    if (result || folded.text.indexOf(wanted, at + 1) >= 0) return null;
    result = { blockId, quote: source.slice(folded.offsets[at].start, folded.offsets[at + wanted.length - 1].end) };
  }
  return result;
}

/** Recover source-verbatim citations; no paraphrase or ambiguous match is accepted. */
function recoverEvidence(anchors, blocks, withNote) {
  if (!Array.isArray(anchors)) return [];
  const result = [];
  const seen = new Set();
  for (const anchor of anchors.slice(0, 20)) {
    const bareQuote = typeof anchor === 'string';
    if (!bareQuote && !isObject(anchor)) continue;
    let quote = bareQuote ? anchor : anchor.quote;
    if (!boundedString(quote, true) || !quote.trim()) continue;
    let blockId = bareQuote ? undefined : anchor.block_id;
    if (typeof blockId !== 'string' || !blocks.get(blockId)?.includes(quote)) {
      // Don't infer the location of a short or commonly repeated phrase.
      if (quote.trim().length < 12) continue;
      let uniqueId;
      let ambiguous = false;
      for (const [id, text] of blocks) {
        if (!text.includes(quote)) continue;
        if (uniqueId !== undefined) { ambiguous = true; break; }
        uniqueId = id;
      }
      if (ambiguous) continue;
      if (uniqueId !== undefined) {
        blockId = uniqueId;
      } else {
        const matched = typographyMatch(blocks, quote);
        if (!matched || !boundedString(matched.quote, true)) continue;
        blockId = matched.blockId;
        quote = matched.quote;
      }
    }
    const dedupeKey = JSON.stringify([blockId, quote]);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const citation = { block_id: blockId, quote };
    if (withNote) citation.note = !bareQuote && boundedString(anchor.note) ? anchor.note : '';
    result.push(citation);
    if (result.length >= ANALYSIS_LIMITS.evidenceItems) break;
  }
  return result;
}

/** Recover source-grounded findings without inventing or paraphrasing evidence. */
export function recoverValidFindings(value, extraction) {
  if (!isObject(value)) return null;
  const blocks = blockLookup(extraction);
  if (!blocks) return null;
  const keys = ['entities', 'relations', 'events', 'claims'];
  const kept = { entities: [], relations: [], events: [], claims: [] };
  const entityById = new Map();
  const keptIds = new Set();
  let discarded = 0;
  let count = 0;
  for (const key of keys) {
    if (!Array.isArray(value[key])) continue;
    const rows = value[key];
    const limit = ANALYSIS_LIMITS[key];
    discarded += Math.max(0, rows.length - limit);
    for (const row of rows.slice(0, limit)) {
      if (!isObject(row) || (typeof row.id === 'string' && keptIds.has(row.id))) {
        discarded++;
        continue;
      }
      const candidate = { entities: [], relations: [], events: [], claims: [] };
      const references = key === 'relations' ? [row.source, row.target]
        : key === 'events' && Array.isArray(row.entities) ? row.entities.slice(0, ANALYSIS_LIMITS.entities + 1)
          : key === 'claims' ? [row.made_by, row.about].filter(id => id !== null) : [];
      const uniqueReferences = [...new Set(references)];
      if (uniqueReferences.some(id => !entityById.has(id))) {
        discarded++;
        continue;
      }
      candidate.entities = uniqueReferences.map(id => entityById.get(id));
      const field = key === 'entities' ? 'evidence_spans' : 'evidence';
      const recovered = { ...row, [field]: recoverEvidence(row[field], blocks, key === 'entities') };
      candidate[key].push(recovered);
      if (!validateAnalysis(candidate, extraction)) {
        discarded++;
        continue;
      }
      kept[key].push(recovered);
      if (key === 'entities') entityById.set(row.id, recovered);
      if (key !== 'relations') keptIds.add(row.id);
      count++;
    }
  }
  return count > 0 && validateAnalysis(kept, extraction) ? { value: kept, discarded } : null;
}

export default validateAnalysis;
