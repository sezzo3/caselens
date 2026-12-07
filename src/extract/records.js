import { isVisible, normalizeText, visibleText } from './quality.js';
import { cssSelector } from './selectors.js';

const MAX_COLUMNS = 50;
const MAX_ROWS = 500;
const MAX_PREVIEWS = 5;
const WIDTH_TOLERANCE = 0.30;
const ignoredTags = new Set(['script', 'style', 'template', 'noscript', 'img', 'picture', 'svg', 'input', 'textarea']);
const boilerplatePattern = /(?:^|[\s_-])(?:nav|navigation|menu|footer|sidebar|ad|ads|advert|sponsored|cookie|consent|newsletter|subscribe)(?:$|[\s_-])/i;
const semanticClassPattern = /(?:^|[\s_-])(title|price|time|date|name|description|summary|author|location)(?:$|[\s_-])/i;

function directSignature(element) {
  return `${element.localName}:${Array.from(element.children).map((child) => child.localName).join(',')}`;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function widthOf(element, rectOf) {
  if (!rectOf) return 0;
  try {
    return Math.max(0, Number(rectOf(element)?.width) || 0);
  } catch {
    return 0;
  }
}

function widthCompatible(items, rectOf) {
  const widths = items.map((item) => widthOf(item, rectOf));
  const measured = widths.filter((width) => width > 0);
  if (!measured.length || measured.length !== items.length) return items;
  const center = median(measured);
  return items.filter((item, index) => Math.abs(widths[index] - center) <= center * WIDTH_TOLERANCE + 0.001);
}

function slug(value) {
  return normalizeText(value).toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
}

function dataKey(element) {
  const itemprop = element.getAttribute('itemprop');
  if (itemprop) return slug(itemprop);
  const attribute = Array.from(element.attributes || []).find(({ name }) => (
    name.startsWith('data-') && !name.startsWith('data-test')
  ));
  return attribute ? slug(attribute.value || attribute.name.slice(5)) : '';
}

function segmentBase(element) {
  const explicit = dataKey(element);
  if (explicit) return explicit;
  if (element.id) return slug(element.id);
  const role = element.getAttribute('role');
  const aria = element.getAttribute('aria-label');
  if (role || aria) return slug(role || aria);
  if (/^h[1-6]$/.test(element.localName)) return 'title';
  if (element.localName === 'time') return 'time';
  if (element.localName === 'a') return 'link';
  if (element.localName === 'p') return 'description';
  if (/[$€£¥]\s?\d/.test(visibleText(element))) return 'price';
  const semanticClass = String(element.getAttribute('class') || '').match(semanticClassPattern);
  if (semanticClass) return semanticClass[1];
  return element.localName || 'value';
}

function segment(element) {
  const base = segmentBase(element) || 'value';
  const siblings = element.parentElement ? Array.from(element.parentElement.children) : [element];
  const index = siblings.indexOf(element);
  const occurrence = siblings.slice(0, index).filter((sibling) => segmentBase(sibling) === base).length;
  return occurrence ? `${base}_${occurrence + 1}` : base;
}

function absoluteLink(element, url) {
  const href = element.getAttribute('href');
  if (!href) return '';
  try {
    return new URL(href, url).href;
  } catch {
    return href;
  }
}

function leafValue(element, options) {
  if (element.localName === 'a') return absoluteLink(element, options.url || options.documentUrl);
  if (element.localName === 'time') return element.getAttribute('datetime') || visibleText(element, options.styleOf);
  if (element.localName === 'data') return element.getAttribute('value') || visibleText(element, options.styleOf);
  if (element.localName === 'meta') return element.getAttribute('content') || '';
  return visibleText(element, options.styleOf);
}

function extractItem(item, options) {
  const values = new Map();
  function walk(element, breadcrumbs) {
    if (ignoredTags.has(element.localName) || !isVisible(element, options.styleOf)) return;
    const path = [...breadcrumbs, segment(element)];
    const children = Array.from(element.children).filter((child) => (
      !ignoredTags.has(child.localName) && isVisible(child, options.styleOf)
    ));
    if (!children.length || /^(?:a|time|data|meta|p|h[1-6])$/.test(element.localName)) {
      values.set(path.join(' > '), leafValue(element, options));
      return;
    }
    for (const child of children) walk(child, path);
  }
  const children = Array.from(item.children);
  if (!children.length) {
    const text = visibleText(item, options.styleOf);
    if (normalizeText(text)) values.set('value', text);
  } else {
    const direct=normalizeText(Array.from(item.childNodes).filter(n=>n.nodeType===3).map(n=>n.nodeValue).join(' '));
    if(direct)values.set('text',direct);
    for (const child of children) walk(child, []);
  }
  return values;
}

function alignRows(items, options) {
  const harvested = items.slice(0, MAX_ROWS);
  const extracted = harvested.map((item) => extractItem(item, options));
  const order = [];
  for (const values of extracted) {
    for (const key of values.keys()) if (!order.includes(key)) order.push(key);
  }

  const populated = order.filter((column) => {
    const empty = extracted.reduce((count, values) => count + (normalizeText(values.get(column)) ? 0 : 1), 0);
    return empty / extracted.length <= 0.8;
  });
  const vectors = new Set();
  const unique = populated.filter((column) => {
    const vector = JSON.stringify(extracted.map((values) => values.get(column) || ''));
    if (vectors.has(vector)) return false;
    vectors.add(vector);
    return true;
  });
  const rawColumns = unique.slice(0, MAX_COLUMNS);
  const used = new Set();
  const columns=rawColumns.map((col,i)=>{
    const base=col.length<=170 && !['__proto__','prototype','constructor','image','src','srcset','logo','video','audio'].includes(col.toLowerCase())
      ? col : `column_${i+1}`;
    let label=base;
    for(let suffix=2;used.has(label.toLowerCase());suffix++)label=`${base}_${suffix}`;
    used.add(label.toLowerCase());
    return label;
  });
  const limit=Math.min(1800,Math.floor(22000/Math.max(1,columns.length)));
  let clipped = rawColumns.some(col=>col.length>170);
  const rows = extracted.map(values => Object.fromEntries(rawColumns.map((column,i)=>{
    const value=values.get(column)||'';
    clipped ||= value.length>limit;
    const end=value.length>limit && /[\uD800-\uDBFF]/.test(value[limit-1]) ? limit-1:limit;
    return [columns[i],value.slice(0,end)];
  })));
  return {
    columns,
    rows,
    columnCapped: unique.length > MAX_COLUMNS, clipped,
    rowCapped: items.length > MAX_ROWS,
  };
}

function boilerplate(parent) {
  if (parent.closest('nav, footer')) return true;
  return boilerplatePattern.test([parent.id, parent.getAttribute('class'), parent.getAttribute('role')].filter(Boolean).join(' '));
}

function makeCandidate(parent, items, originalCount, options) {
  const aligned = alignRows(items, options);
  const textLengths = items.map((item) => visibleText(item, options.styleOf).length);
  const textLength = textLengths.reduce((sum, length) => sum + length, 0);
  const linkLength = items.reduce((sum, item) => sum + Array.from(item.querySelectorAll('a'))
    .reduce((total, link) => total + visibleText(link, options.styleOf).length, 0), 0);
  const linkDensity = textLength ? Math.min(1, linkLength / textLength) : 0;
  const shapeUniformity = originalCount ? items.length / originalCount : 0;
  const isBoilerplate = boilerplate(parent);
  const score = Math.min(items.length, 12) * 100
    + median(textLengths)
    + shapeUniformity * 50
    + aligned.columns.length * 20
    - linkDensity * (aligned.columns.length >= 2 ? 450 : 3000)
    - (isBoilerplate ? 500 : 0);
  const namedFields = aligned.columns.filter(name => /(?:^| > )(?:date|time|price|location|author|link|data|name)(?:$|[_ ])/.test(name));
  const bareText = items.every(item => !item.children.length)
    && textLengths.every(length => length <= 180);
  const distinctFields = aligned.columns.length >= 2 && namedFields.length > 0;
  const titleAndNonProse = items.every(item => item.querySelector('h1,h2,h3,h4')
    && [...item.children].some(child => ['span','data','time','a','div'].includes(child.localName)
      && !child.querySelector('p')) && !item.querySelector('p'));
  if (!bareText && !distinctFields && !titleAndNonProse) return null;
  return {
    score,
    warnings: [
      ...(aligned.clipped ? ['structured-value-limit-reached'] : []),
      ...(aligned.columnCapped ? ['record-column-limit-reached'] : []),
      ...(aligned.rowCapped ? ['record-row-limit-reached'] : []),
    ],
    items,
    set: {
      id: '',
      path: cssSelector(parent, options.root).slice(0,1800),
      itemCount: items.length,
      columns: aligned.columns,
      rows: aligned.rows,
    },
  };
}

function candidates(document, options) {
  const scope = options.root || document.documentElement;
  if (!scope) return [];
  const parents = [scope, ...scope.querySelectorAll('*')].filter((parent) => isVisible(parent, options.styleOf));
  const ancestors = options.seedElement ? new Set() : null;
  if (ancestors) {
    for (let current = options.seedElement; current?.nodeType === 1; current = current.parentElement) ancestors.add(current);
  }
  const output = [];
  for (const parent of parents) {
    if (ancestors && !ancestors.has(parent)) continue;
    const groups = new Map();
    for (const child of Array.from(parent.children)) {
      if (!isVisible(child, options.styleOf)) continue;
      const signature = directSignature(child);
      if (!groups.has(signature)) groups.set(signature, []);
      groups.get(signature).push(child);
    }
    for (const group of groups.values()) {
      if (group.length < 3) continue;
      // Paragraphs, list prose and inline emphasis repeat naturally. Only
      // card containers or explicitly structured rows are record candidates.
      const sample = group[0];
      if (!['article','div','section'].includes(sample.localName)
        && !['row','listitem'].includes(sample.getAttribute('role'))
        && !(sample.localName === 'li' && sample.querySelector('time, h2, h3, [itemprop]') && sample.children.length >= 2)) continue;
      const items = widthCompatible(group, options.rectOf);
      if (items.length >= 3) {
        const candidate = makeCandidate(parent, items, group.length, options);
        if (candidate) output.push(candidate);
      }
    }
  }
  return output;
}

export function detectRecords(document, options = {}) {
  const ranked = candidates(document, options).sort((a, b) => b.score - a.score);
  const viable = ranked.filter((candidate) => candidate.score > 0 && candidate.set.columns.length
    && !(candidate.set.columns.length === 1 && candidate.set.columns[0] === 'link'));
  const previews = viable.slice(0, MAX_PREVIEWS).map((candidate, index) => {
    candidate.set.id = `r${index}`;
    return candidate.set;
  });
  const warnings = [];
  for (const candidate of viable) {
    for (const warning of candidate.warnings) if (!warnings.includes(warning)) warnings.push(warning);
  }
  return { recordSets: previews.length ? [previews[0]] : [], previews, warnings, itemRoots: viable[0]?.items || [] };
}

export default detectRecords;