export const MAX_CASE_ENTITIES = 500;
const STORAGE_KEY = 'caselens.cases';
const MAX_CASES = 100;
const MAX_ANALYSES = 250;
const MAX_FINDINGS = 2000;
const MAX_CASE_BYTES = 7 * 1024 * 1024;
const MAX_PROFILE_BYTES = 9 * 1024 * 1024;
const ANALYSIS_HEADROOM = 1280 * 1024;

function storageLimit() {
  return new Error('CaseLens storage limit reached. Export and remove an old case before adding more evidence. Existing cases were not changed.');
}

export async function ensureStorageRoom(storage) {
  if (typeof storage.getBytesInUse === 'function') {
    const [profile,cases]=await Promise.all([storage.getBytesInUse(null),storage.getBytesInUse(STORAGE_KEY)]);
    if(profile+ANALYSIS_HEADROOM>MAX_PROFILE_BYTES || cases+ANALYSIS_HEADROOM>MAX_CASE_BYTES)throw storageLimit();
  }
  const current=(await storage.get('caselens.activeCaseId'))['caselens.activeCaseId'];
  if(typeof current==='string'){
    const record=(await readCases(storage))[current];
    if(record?.analyses?.length>=MAX_ANALYSES || ['claims','events','relations'].some(key=>record?.[key]?.length>=MAX_FINDINGS))throw storageLimit();
  }
}

// Evidence updates are read/modify/write operations against one storage key.
// Serialize across extension panels, not only within one tab.
const queues = new WeakMap();
function updateCases(storage, job) {
  if (storage === globalThis.chrome?.storage?.local && globalThis.navigator?.locks) {
    return globalThis.navigator.locks.request(STORAGE_KEY, job);
  }
  const next = (queues.get(storage) || Promise.resolve()).then(job, job);
  queues.set(storage, next);
  return next.finally(() => { if (queues.get(storage) === next) queues.delete(storage); });
}

function defaultStorage() {
  const storage = globalThis.chrome?.storage?.local;
  if (!storage) throw new Error('chrome.storage.local is unavailable');
  return storage;
}

async function readCases(storage) {
  const result = await storage.get(STORAGE_KEY);
  const stored=result[STORAGE_KEY];
  if(stored===undefined || stored===null)return Object.create(null);
  if(typeof stored!=='object' || Array.isArray(stored))throw new Error('The saved cases could not be read. Existing data was not changed.');
  return Object.assign(Object.create(null),stored);
}

async function writeCase(storage, value) {
  const cases = await readCases(storage);
  if (!Object.hasOwn(cases,value.id) && Object.keys(cases).length >= MAX_CASES) throw storageLimit();
  cases[value.id] = value;
  const bytes = new TextEncoder().encode(JSON.stringify(cases)).byteLength;
  if (bytes > MAX_CASE_BYTES) throw storageLimit();
  if(typeof storage.getBytesInUse==='function'){
    const [profile,oldCases]=await Promise.all([storage.getBytesInUse(null),storage.getBytesInUse(STORAGE_KEY)]);
    if(profile-oldCases+bytes>MAX_PROFILE_BYTES)throw storageLimit();
  }
  try { await storage.set({ [STORAGE_KEY]: cases }); }
  catch(error) {
    if(/quota/i.test(error?.message || ''))throw storageLimit();
    throw error;
  }
  return value;
}

export async function createCase(name, storage = defaultStorage()) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('A case name is required');
  const now = new Date().toISOString();
  const value = {
    id: globalThis.crypto.randomUUID(), name: name.trim(), createdAt: now, updatedAt: now,
    entities: [], relations: [], events: [], claims: [], analyses: [], warnings: [],
  };
  return updateCases(storage, () => writeCase(storage, value));
}

export async function getCase(caseId, storage = defaultStorage()) {
  const value = (await readCases(storage))[caseId];
  if (!value || typeof value !== 'object') throw new Error('Unknown case');
  if(Array.isArray(value) || value.id!==caseId)throw new Error('The selected case could not be read. Existing data was not changed.');
  const normalized = {...value};
  for(const key of ['entities','relations','events','claims','analyses','warnings']){
    if(!Array.isArray(normalized[key]))normalized[key]=[];
  }
  normalized.name = typeof normalized.name === 'string' ? normalized.name : 'Untitled case';
  return normalized;
}

export async function listCases(storage = defaultStorage()) {
  return Object.values(await readCases(storage))
    .filter(value=>value && typeof value.id==='string')
    .map(({ id, name, createdAt, updatedAt }) => ({ id, name:typeof name==='string'?name:'Untitled case', createdAt, updatedAt }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const normalizeName = (value) => value.trim().toLocaleLowerCase();
const identityNames = (entity) => new Set([entity.name, ...(entity.aliases || [])].map(normalizeName));

function matchingEntity(entities, incoming) {
  const names = identityNames(incoming);
  return entities.find((existing) => existing.type === incoming.type
    && [...identityNames(existing)].some((name) => names.has(name)));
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
  return addAnalysisParts(caseId,[analysis],pageProvenance,storage);
}

export async function addAnalysisParts(caseId, parts, pageProvenance = {}, storage = defaultStorage()) {
  return updateCases(storage, async () => {
    const value = structuredClone(await getCase(caseId,storage));
    if(value.analyses.length>=MAX_ANALYSES)throw storageLimit();
    const analysisId=globalThis.crypto.randomUUID();
    for (const part of parts) mergeAnalysisPart(value,part,analysisId);
    if (['relations','events','claims'].some(key=>value[key].length > MAX_FINDINGS)) throw storageLimit();
    value.analyses.push({id:analysisId,addedAt:new Date().toISOString(),pageProvenance:structuredClone(pageProvenance)});
    value.updatedAt=new Date().toISOString();
    return writeCase(storage,value);
  });
}

function mergeAnalysisPart(value, analysis, analysisId) {
  const analysesByProvenance = new Map(value.analyses.filter(entry=>entry?.pageProvenance)
    .map(entry=>[JSON.stringify(entry.pageProvenance),entry]));
  for(const claim of value.claims){
    if(!claim?.pageProvenance)continue;
    const matching=analysesByProvenance.get(JSON.stringify(claim.pageProvenance));
    if(!matching)continue; // Preserve unmatched legacy provenance.
    matching.id ||= globalThis.crypto.randomUUID();
    claim.analysisId ||= matching.id;
    delete claim.pageProvenance;
  }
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
      && event.date_precision === incoming.date_precision
      && event.entities.length === entities.length && entities.every(id => event.entities.includes(id))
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
    const made_by = incoming.made_by === null ? null : idMap.get(incoming.made_by);
    const about = incoming.about === null ? null : idMap.get(incoming.about);
    if ((incoming.made_by !== null && !made_by) || (incoming.about !== null && !about)) continue;
    const id = uniqueId(incoming.id, claimIds, 'c');
    value.claims.push({
      ...structuredClone(incoming), id, made_by, about,
      analysisId,
    });
  }

  if (truncated) {
    value.warnings.push(`Case entity limit of ${MAX_CASE_ENTITIES} reached; truncated ${truncated} new entities.`);
  }

}

export async function clearCase(caseId, storage = defaultStorage()) {
  return updateCases(storage, async () => {
    const cases = await readCases(storage); delete cases[caseId];
    await storage.set({[STORAGE_KEY]:cases,caselensCapture:null});
  });
}

export function createEvidenceStore(storage = defaultStorage()) {
  return {
    createCase: (name) => createCase(name, storage),
    addAnalysis: (caseId, analysis, pageProvenance) => addAnalysis(caseId, analysis, pageProvenance, storage),
    getCase: (caseId) => getCase(caseId, storage),
    listCases: () => listCases(storage),
  };
}
