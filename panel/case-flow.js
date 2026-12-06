import { createCase, addAnalysis, getCase, listCases, clearCase } from '../src/store.js';
import { validateAnalysis } from '../src/schema.js';

// The rendered snapshot is the export snapshot. Only evidence quotes, never raw
// page text, are retained; namespaced anchors prevent cross-page b0 collisions.
export function createCaseFlow({ storage = globalThis.chrome.storage.local, render }) {
  let activeId;
  async function load(id) {
    const record = await getCase(id, storage);
    activeId = id;
    await storage.set({ 'caselens.activeCaseId': id });
    render(record, { blocks: record.analyses.flatMap(a => a.pageProvenance.blocks || []) });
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
    async accept({ analysis, extraction }) {
      const { entities, relations, events, claims } = analysis;
      const value = structuredClone({entities, relations, events, claims});
      if (!validateAnalysis(value, extraction)) throw new Error('Invalid analysis; case was not changed');
      const prefix = globalThis.crypto.randomUUID();
      const blocks = new Map();
      for (const item of [...value.entities, ...value.relations, ...value.events, ...value.claims]) {
        for (const anchor of item.evidence_spans || item.evidence || []) {
          anchor.block_id = `${prefix}:${anchor.block_id}`;
          if (!blocks.has(anchor.block_id)) blocks.set(anchor.block_id, { id: anchor.block_id, text: '', sourceUrl: extraction.url });
          const block = blocks.get(anchor.block_id);
          block.text += `${anchor.quote}\n`;
        }
      }
      await addAnalysis(activeId, value, { url: extraction.url, title: extraction.title, blocks: [...blocks.values()] }, storage);
      return load(activeId);
    },
  };
}
