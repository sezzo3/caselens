import { isVisible, normalizeText, visibleText } from './quality.js';

const BLOCK_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'blockquote', 'pre', 'figcaption', 'dt', 'dd', 'time']);
const TYPE = { blockquote: 'quote', pre: 'code', figcaption: 'caption' };
const MEDIA = new Set(['img', 'picture', 'source', 'svg', 'video', 'audio', 'iframe', 'embed', 'object', 'canvas']);

function typeOf(element) {
  return TYPE[element.localName] || element.localName;
}

function positionalPath(element, root) {
  const parts = [];
  for (let current = element; current?.nodeType === 1; current = current.parentElement) {
    const siblings = current.parentElement
      ? Array.from(current.parentElement.children).filter((item) => item.localName === current.localName)
      : [current];
    parts.unshift(`${current.localName}:nth-of-type(${siblings.indexOf(current) + 1})`);
    if (current === root) break;
  }
  return parts.join(' > ');
}

function inside(element, ancestor) {
  for (let current = element; current?.nodeType === 1; current = current.parentElement) {
    if (current === ancestor) return true;
  }
  return false;
}

/** Walk readable DOM in document order, without emitting structured/media subtrees as prose. */
export function extractBlocks(root, options = {}) {
  if (!root?.querySelectorAll) return [];
  const excluded = options.exclude || [];
  const candidates = [
    ...(BLOCK_TAGS.has(root.localName) ? [root] : []),
    ...root.querySelectorAll(Array.from(BLOCK_TAGS).join(',')),
  ];
  const blocks = [];
  let previousText = null;
  for (const element of candidates) {
    if (!isVisible(element, options.styleOf) || excluded.some((item) => item && inside(element, item))) continue;
    let nested = false;
    let media = false;
    for (let parent = element.parentElement; parent && parent !== root.parentElement; parent = parent.parentElement) {
      if (BLOCK_TAGS.has(parent.localName)) { nested = true; break; }
      if (MEDIA.has(parent.localName)) { media = true; break; }
    }
    if (nested || media) continue;
    const code = element.localName === 'pre';
    const text = code ? (element.textContent || '').replace(/\r\n?/g, '\n').trim() : visibleText(element, options.styleOf);
    if (!text || (!code && !normalizeText(text))) continue;
    if (text === previousText) continue;
    previousText = text;
    blocks.push({
      id: `b${blocks.length}`,
      type: typeOf(element),
      text,
      path: positionalPath(element, root),
      sourceUrl: options.url || root.ownerDocument?.location?.href || 'https://example.invalid/',
      pageNumber: null,
    });
  }
  return blocks;
}

export default extractBlocks;
