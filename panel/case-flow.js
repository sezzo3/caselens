import { createCase, addAnalysisParts, getCase, listCases, clearCase } from '../src/store.js';
import { validateAnalysis } from '../src/schema.js';

// The rendered snapshot is the export snapshot. Only evidence quotes, never raw
// page text, are retained; namespaced anchors prevent cross-page b0 collisions.
export function createCaseFlow({ storage = globalThis.chrome.storage.local, render }) {
  let activeId;
  async function load(id) {
    const record = await getCase(id, storage);
    activeId = id;
    await storage.set({ 'caselens.activeCaseId': id });
    render(record, { blocks: record.analyses.flatMap(a => a?.pageProvenance?.blocks || []) });
    return record;
  }
  return {
    get activeId() { return activeId; },
    list: () => listCases(storage),
    select: load,
    async newCase(name) { return load((await createCase(name?.trim() || 'Untitled case', storage)).id); },
    async clear() {
      await clearCase(activeId, storage);
      const remaining = await listCases(storage);
      return load(remaining[0]?.id || (await createCase('Untitled case', storage)).id);
    },
    async init() {
      const cases = await listCases(storage);
      const saved = (await storage.get('caselens.activeCaseId'))['caselens.activeCaseId'];
      return load(cases.find(c => c.id === saved)?.id || cases[0]?.id || (await createCase('Untitled case', storage)).id);
    },
    async accept({ analysis, analysisParts, extraction }) {
      const values = (analysisParts || [analysis]).map(({entities,relations,events,claims})=>
        structuredClone({entities,relations,events,claims}));
      for (const value of values) {
        if (!validateAnalysis(value, extraction)) throw new Error('Invalid analysis; case was not changed');
      }
      const prefix = globalThis.crypto.randomUUID();
      const blocks = new Map();
      const seenQuotes = new Map();
      const originals = new Map((extraction.blocks || []).map(block => [block.id, block]));
      for (const value of values) for (const item of [...value.entities, ...value.relations, ...value.events, ...value.claims]) {
        for (const anchor of item.evidence_spans || item.evidence || []) {
          const original = originals.get(anchor.block_id);
          anchor.block_id = `${prefix}:${anchor.block_id}`;
          if (!blocks.has(anchor.block_id)) {
            seenQuotes.set(anchor.block_id,new Set());
            blocks.set(anchor.block_id, {
              id:anchor.block_id, text:'', sourceUrl:original?.sourceUrl || extraction.url,
              ...(Number.isInteger(original?.pageNumber) ? {pageNumber:original.pageNumber} : {}),
              ...(original?.evidenceRow ? {evidenceRow:original.evidenceRow, evidenceColumn:original.evidenceColumn} : {}),
            });
          }
          const block = blocks.get(anchor.block_id);
          const quotes = seenQuotes.get(anchor.block_id);
          if (!quotes.has(anchor.quote)) {
            quotes.add(anchor.quote);
            block.text += `${anchor.quote}\n`;
          }
        }
      }
      await addAnalysisParts(activeId, values, { url: extraction.url, title: extraction.title, blocks: [...blocks.values()] }, storage);
      return load(activeId);
    },
  };
}
