import { analyse, buildPageFacts } from '../src/llm.js';

/** Runs an approved, single-use analysis job within the visible extension panel. */
export async function runApprovedAnalysis(job, { signal, fetchImpl } = {}) {
  const { extraction, toolContext, settings, focused } = job;
  let coverage;
  let discardedFindings = 0;
  const analysis = await analyse(extraction.text, { ...extraction, toolContext }, settings, {
    signal, fetchImpl, focused,
    onPartial: count => { discardedFindings = count; },
    onCoverage: value => { coverage = value; },
  });
  signal?.throwIfAborted();
  return { extraction, discardedFindings, coverage, focused, analysis: { ...analysis, page_facts: buildPageFacts(extraction) } };
}
