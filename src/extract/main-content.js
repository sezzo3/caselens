import { measureQuality, passesQuality, qualityScore } from './quality.js';

const networkDisabled = () => Promise.reject(new Error('network disabled'));

export function createDefuddle(DefuddleClass, document, options = {}) {
  if (options.useAsync !== false) throw new TypeError('Defuddle requires useAsync:false');
  return new DefuddleClass(document, { ...options, fetch: networkDisabled });
}

function cloneContext(document, options) {
  const clone = document.cloneNode(true);
  const originals = [document.documentElement, ...document.querySelectorAll('*')];
  const clones = [clone.documentElement, ...clone.querySelectorAll('*')];
  const originalByClone = new Map(clones.map((element, index) => [element, originals[index]]));
  return {
    clone,
    qualityOptions: {
      styleOf: options.styleOf ? (element) => {
        const original = originalByClone.get(element);
        return original ? options.styleOf(original) : undefined;
      } : undefined,
      rectOf: options.rectOf ? (element) => {
        const original = originalByClone.get(element);
        return original ? options.rectOf(original) : undefined;
      } : undefined,
    },
  };
}

function contentRoot(result, options) {
  const content = result?.content ?? result;
  if (content?.nodeType === 1) return content;
  if (typeof content !== 'string' || !content.trim()) return null;
  if (options.parseContent) return options.parseContent(content);
  const Parser = options.DOMParser || globalThis.DOMParser;
  if (!Parser) return null;
  return new Parser().parseFromString(`<!doctype html><html><body>${content}</body></html>`, 'text/html').body;
}

function candidate(root, strategy, qualityOptions) {
  return root ? { root, strategy, qualityOptions, quality: measureQuality(root, qualityOptions) } : null;
}

function finish(candidateValue, confidence = 'medium') {
  return { ...candidateValue, confidence, warnings: [] };
}

export function selectMainContent(document, options = {}) {
  const candidates = [];
  const semanticContext = cloneContext(document, options);
  const semanticRoots = Array.from(semanticContext.clone.querySelectorAll('main, article, [role="main"]'));
  const semanticCandidates = semanticRoots.map((root) => candidate(root, 'semantic', semanticContext.qualityOptions));
  semanticCandidates.sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality)
    || semanticRoots.indexOf(b.root) - semanticRoots.indexOf(a.root));
  candidates.push(...semanticCandidates);
  const semantic = semanticCandidates.find((item) => passesQuality(item.quality));
  if (semantic) {
    const ancestor=semantic.root.parentElement?.closest('main,[role="main"]');
    const broader=semanticCandidates.find(item=>item.root===ancestor);
    if(broader && broader.quality.chars-semantic.quality.chars>=120
      && broader.quality.linkDensity<=0.25 && passesQuality(broader.quality)
      && broader.quality.boilerplateHits<=semantic.quality.boilerplateHits+1){
      return {...finish(broader),warnings:['used-broader-prose-coverage']};
    }
    const body = candidate(semanticContext.clone.body, 'density', semanticContext.qualityOptions);
    const omittedChars = (body?.quality.chars || 0) - semantic.quality.chars;
    if (body && omittedChars >= 300 && (omittedChars >= 650 || omittedChars >= semantic.quality.chars * 0.35)) {
      if (passesQuality(body.quality) && body.quality.linkDensity <= 0.25 && body.quality.boilerplateHits <= semantic.quality.boilerplateHits + 1) {
        return {...finish(body), warnings:['used-broader-prose-coverage']};
      }
      return {...finish(semantic), warnings:['selected-content-covers-only-part-of-page']};
    }
    if (!semantic.quality.paragraphs || semantic.quality.linkDensity > 0.45) {
      return {...finish(semantic), warnings:['link-heavy-or-structured-only-content']};
    }
    return finish(semantic, 'high');
  }

  if (options.Defuddle) {
    try {
      const context = cloneContext(document, options);
      const defuddle = createDefuddle(options.Defuddle, context.clone, {
        useAsync: false,
        removeImages: true,
        markdown: false,
        debug: false,
      });
      const parsed = candidate(contentRoot(defuddle.parse(), options), 'defuddle', context.qualityOptions);
      if (parsed) candidates.push(parsed);
      if (parsed && passesQuality(parsed.quality)) return finish(parsed);
    } catch {
      // A parser failure is a normal fallback condition, never a page mutation.
    }
  }

  if (options.Readability) {
    try {
      const context = cloneContext(document, options);
      const readability = new options.Readability(context.clone, {
        charThreshold: 140,
        serializer: (element) => element,
      });
      const parsed = candidate(contentRoot(readability.parse(), options), 'readability', context.qualityOptions);
      if (parsed) candidates.push(parsed);
      if (parsed && passesQuality(parsed.quality)) return finish(parsed);
    } catch {
      // Density selection below remains available if Readability cannot parse.
    }
  }

  const densityContext = cloneContext(document, options);
  const densityRoots = Array.from(densityContext.clone.querySelectorAll('div, section, body'));
  const densityCandidates = densityRoots
    .map((root) => candidate(root, 'density', densityContext.qualityOptions))
    .filter((item) => item.quality.chars > 0 || item.quality.datasetRows > 0);
  densityCandidates.sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality)
    || densityRoots.indexOf(b.root) - densityRoots.indexOf(a.root));
  const density = densityCandidates[0];
  if (density) candidates.push(density);
  if (density && passesQuality(density.quality)) return finish(density);

  const nonEmpty = candidates.filter((item) => item.quality.chars > 0 || item.quality.datasetRows > 0);
  nonEmpty.sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality));
  if (!nonEmpty.length) return null;
  return { ...nonEmpty[0], confidence: 'low', warnings: ['no-candidate-met-quality-threshold'] };
}

export default selectMainContent;
