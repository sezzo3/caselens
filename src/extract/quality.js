const whitespace = /\s+/g;
const boilerplatePattern = /(?:^|[\s_-])(?:ad|ads|advert|advertisement|advertising|sponsored|social|share|sharing|cookie|consent|gdpr|newsletter|subscribe|paywall|meter|modal|overlay|comments?)(?:$|[\s_-])/i;
const excludedTextTags = new Set(['script', 'style', 'template', 'noscript', 'input', 'textarea']);

export function normalizeText(value) {
  return (value || '').replace(whitespace, ' ').trim();
}

function hidden(element, styleOf) {
  if (!element || element.hidden || element.getAttribute?.('aria-hidden') === 'true' || element.hasAttribute?.('data-test-hidden')) return true;
  if (/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(element.getAttribute?.('style') || '')) return true;
  if (!styleOf) return false;
  try {
    const style = styleOf(element);
    return style?.display === 'none' || style?.visibility === 'hidden';
  } catch {
    return true;
  }
}

export function isVisible(element, styleOf) {
  for (let current = element; current?.nodeType === 1; current = current.parentElement) {
    if (hidden(current, styleOf)) return false;
  }
  return true;
}

export function visibleText(root, styleOf) {
  const parts = [];
  const blockBoundary = new Set(['br','div','section','article','p','li','blockquote','h1','h2','h3','h4','h5','h6','td','th','tr','dt','dd']);
  function walk(element) {
    if (excludedTextTags.has(element.localName) || !isVisible(element, styleOf)) return;
    const boundary = blockBoundary.has(element.localName);
    if (boundary) parts.push(' ');
    for (const child of element.childNodes || []) {
      if (child.nodeType === 3) parts.push(child.nodeValue || '');
      else if (child.nodeType === 1) walk(child);
    }
    if (boundary) parts.push(' ');
  }
  if (root) walk(root);
  return normalizeText(parts.join(''));
}

function directChildSignature(element) {
  return Array.from(element.children).map((child) => child.localName).join(',');
}

function datasetCounts(root, styleOf) {
  const tableRows = Array.from(root.querySelectorAll('tr')).filter((row) => isVisible(row, styleOf)).length;
  let repeatedRows = 0;
  const containers = [root, ...root.querySelectorAll('*')];
  for (const container of containers) {
    if (!isVisible(container, styleOf)) continue;
    const groups = new Map();
    for (const child of container.children) {
      if (!isVisible(child, styleOf)) continue;
      const signature = `${child.localName}:${directChildSignature(child)}`;
      groups.set(signature, (groups.get(signature) || 0) + 1);
    }
    for (const count of groups.values()) repeatedRows = Math.max(repeatedRows, count);
  }
  return { tableRows, repeatedRows };
}

function boilerplateHits(root) {
  return [root, ...root.querySelectorAll('*')].filter((element) => {
    const signature = [element.id, element.getAttribute('class'), element.getAttribute('role'), element.getAttribute('aria-label')].filter(Boolean).join(' ');
    return boilerplatePattern.test(signature);
  }).length;
}

export function measureQuality(root, options = {}) {
  if (!root) return { chars: 0, paragraphs: 0, linkDensity: 0, datasetRows: 0, tableRows: 0, boilerplateHits: 0 };
  const styleOf = options.styleOf;
  const text = visibleText(root, styleOf);
  const chars = text.length;
  const paragraphs = (root.localName === 'p' ? [root] : Array.from(root.querySelectorAll('p')))
    .filter((paragraph) => isVisible(paragraph, styleOf) && visibleText(paragraph, styleOf)).length;
  const linkChars = Array.from(root.querySelectorAll('a'))
    .filter((link) => isVisible(link, styleOf))
    .reduce((total, link) => total + visibleText(link, styleOf).length, 0);
  const { tableRows, repeatedRows } = datasetCounts(root, styleOf);

  return {
    chars,
    paragraphs,
    linkDensity: chars ? Math.min(1, linkChars / chars) : 0,
    datasetRows: Math.max(tableRows, repeatedRows),
    tableRows,
    boilerplateHits: boilerplateHits(root),
  };
}

export function passesQuality(quality) {
  return (quality.chars >= 400 && quality.paragraphs >= 2 && quality.linkDensity < 0.5)
    || (quality.chars >= 120 && quality.paragraphs >= 1 && quality.linkDensity < 0.25)
    || (quality.datasetRows >= 3 && quality.chars >= 30 && quality.linkDensity < 0.65)
    || quality.tableRows >= 2;
}

export function qualityScore(quality) {
  return quality.chars * (1 - quality.linkDensity)
    + 100 * quality.paragraphs
    + 50 * quality.datasetRows
    - 500 * quality.boilerplateHits;
}
