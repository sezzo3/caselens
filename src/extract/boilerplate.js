import { measureQuality, visibleText } from './quality.js';

const ALWAYS_REMOVE = new Set(['script', 'style', 'template', 'noscript', 'form', 'nav']);
const GLOBAL_LANDMARKS = new Set(['header', 'footer', 'aside']);
const PATTERNS = [
  ['advertising', /(?:^|[\s_:-])(?:ad|ads|advert|advertisement|advertising|sponsored)(?:$|[\s_:-])/i],
  ['social', /(?:^|[\s_:-])(?:social|share|sharing)(?:$|[\s_:-])/i],
  ['consent', /(?:^|[\s_:-])(?:cookie|cookies|consent|gdpr)(?:$|[\s_:-])/i],
  ['newsletter', /(?:^|[\s_:-])(?:newsletter|subscribe|subscription)(?:$|[\s_:-])/i],
  ['paywall', /(?:^|[\s_:-])(?:paywall|meter|metered|subscription-wall)(?:$|[\s_:-])/i],
  ['overlay', /(?:^|[\s_:-])(?:modal|overlay)(?:$|[\s_:-])/i],
  ['comments', /(?:^|[\s_:-])(?:comment|comments|comment-section|disqus)(?:$|[\s_:-])/i],
];

function signatureOf(element) {
  return [
    element.id,
    element.getAttribute('class'),
    element.getAttribute('role'),
    element.getAttribute('aria-label'),
    element.getAttribute('aria-labelledby'),
  ].filter(Boolean).join(' ');
}

function patternFor(element) {
  const signature = signatureOf(element);
  return PATTERNS.find(([, pattern]) => pattern.test(signature))?.[0] || null;
}

function isProtected(element, root, forum) {
  if (element === root || element.contains(root)) return true;
  if (element.closest('article header, aside[role="note"], [role="note"], .callout')) return true;
  return forum && Boolean(element.closest('.forum-post, .post, .comment, .comments, [itemtype*="DiscussionForumPosting"]'));
}

function isForum(root, options) {
  if (options.sourceType === 'forum') return true;
  const scripts = root.ownerDocument.querySelectorAll('script[type="application/ld+json"]');
  return Array.from(scripts).some((script) => /DiscussionForumPosting/i.test(script.textContent || ''))
    || Boolean(root.querySelector('[itemtype*="DiscussionForumPosting"], .forum-post'));
}

function originalPairing(document, originalDocument) {
  if (!originalDocument || originalDocument === document) return new Map();
  const originals = [originalDocument.documentElement, ...originalDocument.querySelectorAll('*')];
  const clones = [document.documentElement, ...document.querySelectorAll('*')];
  return new Map(clones.map((element, index) => [element, originals[index]]));
}

/** Remove boilerplate only from a cloned tree; return counts, never removed text. */
export function stripBoilerplate(root, options = {}) {
  if (!root || root.nodeType !== 1 || !root.ownerDocument) throw new TypeError('A cloned element root is required');
  const document = options.document || root.ownerDocument;
  const originals = originalPairing(document, options.originalDocument);
  const styleOf = options.styleOf ? (element) => options.styleOf(originals.get(element) || element) : undefined;
  const rectOf = options.rectOf ? (element) => options.rectOf(originals.get(element) || element) : undefined;
  const forum = isForum(root, options);
  const reasons = {};
  const removedRoots = new Set();
  let removed = 0;

  function detached(element) {
    for (let current = element; current; current = current.parentElement) {
      if (removedRoots.has(current)) return true;
    }
    return false;
  }

  function remove(element, reason) {
    if (detached(element) || isProtected(element, root, forum)) return;
    element.remove();
    removedRoots.add(element);
    removed += 1;
    reasons[reason] = (reasons[reason] || 0) + 1;
  }

  const elements = Array.from(document.querySelectorAll('*'));
  for (const element of elements) {
    if (detached(element) || isProtected(element, root, forum)) continue;
    const tag = element.localName;
    if (ALWAYS_REMOVE.has(tag)) {
      remove(element, tag === 'nav' ? 'navigation' : 'unsafe-or-form');
      continue;
    }

    const pattern = patternFor(element);
    if (pattern && !(forum && pattern === 'comments')) {
      remove(element, `pattern:${pattern}`);
      continue;
    }

    const outsideRoot = !root.contains(element);
    const role = element.getAttribute('role');
    if (outsideRoot && (GLOBAL_LANDMARKS.has(tag) || ['banner', 'navigation', 'contentinfo', 'complementary'].includes(role))) {
      remove(element, 'global-landmark');
      continue;
    }

    const position = styleOf?.(element)?.position || '';
    if (position === 'fixed' || position === 'sticky') {
      const chars = visibleText(element, styleOf).length;
      const quality = measureQuality(element, { styleOf });
      const rect = rectOf?.(element);
      const small = chars < 200 || (rect?.width > 0 && rect.width < 320);
      const linkDense = quality.chars > 0 && quality.linkDensity >= 0.5;
      if (small || linkDense) remove(element, small ? 'fixed-small' : 'fixed-link-dense');
    }
  }

  const groupedReasons = {};
  for (const [reason, count] of Object.entries(reasons)) {
    const group = reason.startsWith('pattern:') ? 'pattern' : reason;
    groupedReasons[group] = (groupedReasons[group] || 0) + count;
  }
  return { root, debug: { removed, reasons: groupedReasons } };
}

export default stripBoilerplate;
