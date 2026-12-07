import { analyse, buildPageFacts } from '../src/llm.js';
import { sourceBatches } from '../src/prompts.js';

/** Runs an approved, single-use analysis within the visible extension panel. */
export async function runApprovedAnalysis(job, { signal, fetchImpl, onProgress } = {}) {
  const { extraction, toolContext, settings, focused } = job;
  const batches = focused ? [null] : sourceBatches(extraction.blocks);
  const analysisParts = [];
  let coverage = {selected:0,total:0};
  let discardedFindings = 0;
  for (const [i,passages] of batches.entries()) {
    signal?.throwIfAborted();
    onProgress?.({ current:i+1, total:batches.length });
    let result;
    try { result = await analyse(extraction.text, { ...extraction, toolContext:i===0 ? toolContext : undefined }, settings, {
      signal, fetchImpl, focused,
      ...(passages ? {batch:{passages,index:i+1,count:batches.length}} : {}),
      onPartial: count => { discardedFindings += count; },
      onCoverage: value => { coverage = {selected:coverage.selected+value.selected,total:value.total}; },
    }); } catch (cause) {
      if (signal?.aborted || batches.length === 1) throw cause;
      throw Object.assign(new Error(`Batch ${i+1} of ${batches.length}: ${cause.message} No new analysis was saved.`,{cause}), {
        code:cause.code,rawOutput:cause.rawOutput,
      });
    }
    analysisParts.push(result);
  }
  signal?.throwIfAborted();
  return {
    extraction, discardedFindings, coverage, focused, analysisParts,
    ...(analysisParts.length===1 ? {analysis:{...analysisParts[0],page_facts:buildPageFacts(extraction)}} : {}),
  };
}
