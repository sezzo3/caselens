export const MAX_CASE_ENTITIES = 500;
const STORAGE_KEY = 'caselens.cases';

function defaultStorage() {
  const storage = globalThis.chrome?.storage?.local;
  if (!storage) throw new Error('chrome.storage.local is unavailable');
  return storage;
}

async function readCases(storage) {
  const result = await storage.get(STORAGE_KEY);
  return result[STORAGE_KEY] || {};
}

async function writeCase(storage, value) {
  const cases = await readCases(storage);
  cases[value.id] = value;
  await storage.set({ [STORAGE_KEY]: cases });
  return value;
}

export async function createCase(name, storage = defaultStorage()) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('A case name is required');
  const now = new Date().toISOString();
  const value = {
    id: globalThis.crypto.randomUUID(), name: name.trim(), createdAt: now, updatedAt: now,
    entities: [], relations: [], events: [], claims: [], analyses: [], warnings: [],
  };
  return writeCase(storage, value);
}

export async function getCase(caseId, storage = defaultStorage()) {
  const value = (await readCases(storage))[caseId];
  if (!value) throw new Error('Unknown case');
  return value;
}

export async function listCases(storage = defaultStorage()) {
  return Object.values(await readCases(storage))
    .map(({ id, name, createdAt, updatedAt }) => ({ id, name, createdAt, updatedAt }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const normalizeName = (value) => value.trim().toLocaleLowerCase();
const identityNames = (entity) => new Set([entity.name, ...(entity.aliases || [])].map(normalizeName));

function matchingEntity(entities, incoming) {
  const names = identityNames(incoming);
  return entities.find((existing) => [...identityNames(existing)].some((name) => names.has(name)));
}

function mergeUnique(left, right) {
  const values = [...left];
  const seen = new Set(left.map((value) => JSON.stringify(value)));
  for (const value of right) {
    const key = JSON.stringify(value);
    if (!seen.has(key)) { seen.add(key); values.push(value); }
  }
  return values;
}

function mergeAliases(existing, incoming) {
  const aliases = [];
  const seen = new Set([normalizeName(existing.name)]);
  for (const alias of [...(existing.aliases || []), incoming.name, ...(incoming.aliases || [])]) {
    const normalized = normalizeName(alias);
    if (!seen.has(normalized)) { seen.add(normalized); aliases.push(alias); }
  }
  return aliases;
}

function uniqueId(preferred, used, prefix) {
  if (!used.has(preferred)) { used.add(preferred); return preferred; }
  let index = 1;
  while (used.has(`${prefix}${index}`)) index += 1;
  const id = `${prefix}${index}`;
  used.add(id);
  return id;
}

/** Token Jaccard similarity used for same-date event deduplication. */
export function descriptionSimilarity(left, right) {
  const tokens = (value) => new Set(value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  const a = tokens(left);
  const b = tokens(right);
  const intersection = [...a].filter((token) => b.has(token)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 1 : intersection / union;
}

export async function addAnalysis(caseId, analysis, pageProvenance = {}, storage = defaultStorage()) {
  const value = await getCase(caseId, storage);
  const idMap = new Map();
  const entityIds = new Set(value.entities.map((entity) => entity.id));
  let truncated = 0;

  for (const incoming of analysis.entities) {
    const existing = matchingEntity(value.entities, incoming);
    if (existing) {
      idMap.set(incoming.id, existing.id);
      existing.aliases = mergeAliases(existing, incoming);
      existing.mentions = Math.max(existing.mentions, incoming.mentions);
      existing.confidence = Math.max(existing.confidence, incoming.confidence);
      existing.evidence_spans = mergeUnique(existing.evidence_spans, incoming.evidence_spans);
      continue;
    }
    if (value.entities.length >= MAX_CASE_ENTITIES) {
      idMap.set(incoming.id, null);
      truncated += 1;
      continue;
    }
    const id = uniqueId(incoming.id, entityIds, 'e');
    idMap.set(incoming.id, id);
    value.entities.push({ ...structuredClone(incoming), id });
  }

  for (const relation of analysis.relations) {
    const source = idMap.get(relation.source);
    const target = idMap.get(relation.target);
    if (source && target) value.relations.push({ ...structuredClone(relation), source, target });
  }

  const eventIds = new Set(value.events.map((event) => event.id));
  for (const incoming of analysis.events) {
    const entities = [...new Set(incoming.entities.map((id) => idMap.get(id)).filter(Boolean))];
    const duplicate = value.events.find((event) => event.date === incoming.date
      && descriptionSimilarity(event.description, incoming.description) >= 0.8);
    if (duplicate) {
      duplicate.entities = [...new Set([...duplicate.entities, ...entities])];
      duplicate.confidence = Math.max(duplicate.confidence, incoming.confidence);
      duplicate.evidence = mergeUnique(duplicate.evidence, incoming.evidence);
      continue;
    }
    const id = uniqueId(incoming.id, eventIds, 'v');
    value.events.push({ ...structuredClone(incoming), id, entities });
  }

  const claimIds = new Set(value.claims.map((claim) => claim.id));
  for (const incoming of analysis.claims) {
    const made_by = idMap.get(incoming.made_by);
    const about = idMap.get(incoming.about);
    if (!made_by || !about) continue;
    const id = uniqueId(incoming.id, claimIds, 'c');
    value.claims.push({
      ...structuredClone(incoming), id, made_by, about,
      pageProvenance: structuredClone(pageProvenance),
    });
  }

  if (truncated) {
    value.warnings.push(`Case entity limit of ${MAX_CASE_ENTITIES} reached; truncated ${truncated} new entities.`);
  }
  value.analyses.push({ addedAt: new Date().toISOString(), pageProvenance: structuredClone(pageProvenance) });
  value.updatedAt = new Date().toISOString();
  return writeCase(storage, value);
}

export async function clearCase(caseId, storage = defaultStorage()) {
  const cases = await readCases(storage); delete cases[caseId];
  await storage.set({[STORAGE_KEY]:cases,caselensCapture:null});
}

export function createEvidenceStore(storage = defaultStorage()) {
  return {
    createCase: (name) => createCase(name, storage),
    addAnalysis: (caseId, analysis, pageProvenance) => addAnalysis(caseId, analysis, pageProvenance, storage),
    getCase: (caseId) => getCase(caseId, storage),
    listCases: () => listCases(storage),
  };
}
