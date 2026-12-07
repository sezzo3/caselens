import { EXTRACTION_LIMITS } from './contract.js';

export const METADATA_LIMITS = Object.freeze({
  jsonLdScriptBytes: 256 * 1024,
  jsonLdPageBytes: 1024 * 1024,
  jsonLdNodes: 500,
  microdataItems: 500,
  microdataProperties: 20,
  valueChars: 2_000,
  entities: 100,
  events: 50,
  claims: 50,
});

const ARTICLE_TYPES = ['NewsArticle', 'Article', 'BlogPosting', 'Report'];
const ENTITY_TYPES = new Set(['Person', 'Organization', 'Place', 'Product']);
const KNOWN_META = new Set([
  'og:title', 'og:site_name', 'og:description', 'og:image', 'og:image:alt',
  'og:url', 'og:type', 'og:locale', 'article:published_time',
  'article:modified_time', 'article:author',
]);
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const ASSET_KEYS = new Set([
  'image', 'imageurl', 'src', 'srcset', 'thumbnailurl', 'contenturl',
  'embedurl', 'logo', 'favicon', 'associatedmedia', 'audio', 'video',
]);
const encoder = new TextEncoder();

function normalizeType(value) {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== 'string') return null;
  const tail = first.split(/[\/#]/).pop();
  return tail || null;
}

function typesOf(node) {
  const values = Array.isArray(node?.['@type']) ? node['@type'] : [node?.['@type']];
  return values.map(normalizeType).filter(Boolean);
}

function safeKey(key) {
  return typeof key === 'string' && key.length <= 200 && !DANGEROUS_KEYS.has(key) && !ASSET_KEYS.has(key.toLowerCase().replace(/[_-]/g, ''));
}

function cleanText(value, max = METADATA_LIMITS.valueChars) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function resolveHttpUrl(value, baseUrl, max = 2000) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim(), baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > max) return null;
    return url.href;
  } catch {
    return null;
  }
}

function sanitizeJson(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value.slice(0, METADATA_LIMITS.valueChars);
  if (depth >= 20 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeJson(item, depth + 1)).filter((item) => item !== undefined);
  }
  const result = {};
  let count = 0;
  for (const [key, item] of Object.entries(value)) {
    if (count >= 50) break;
    if (!safeKey(key)) continue;
    const clean = sanitizeJson(item, depth + 1);
    if (clean !== undefined) {
      result[key] = clean;
      count += 1;
    }
  }
  return result;
}

function scriptFits(text, maxBytes) {
  const output = new Uint8Array(maxBytes + 1);
  const { read, written } = encoder.encodeInto(text, output);
  return { fits: read === text.length && written <= maxBytes, bytes: written };
}

function makeDomWalker(document, options) {
  const now = options.now || Date.now;
  const deadline = now() + EXTRACTION_LIMITS.maxWallTimeMs;
  let visited = 0;
  let stopped = false;

  function walk(root, callback, depth = 0) {
    if (!root || stopped || depth > EXTRACTION_LIMITS.maxDepth) return;
    if (visited >= EXTRACTION_LIMITS.maxNodes || now() >= deadline) {
      stopped = true;
      return;
    }
    visited += 1;
    callback(root, depth);
    let child = root.firstElementChild;
    while (child && !stopped) {
      walk(child, callback, depth + 1);
      child = child.nextElementSibling;
    }
  }

  return { walk, stopped: () => stopped };
}

function isHidden(element, styleOf) {
  if (!element || element.hidden || element.getAttribute?.('aria-hidden') === 'true' || element.hasAttribute?.('data-test-hidden')) return true;
  const inline = element.getAttribute?.('style') || '';
  if (/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(inline)) return true;
  if (!styleOf) return false;
  try {
    const style = styleOf(element);
    return style?.display === 'none' || style?.visibility === 'hidden';
  } catch {
    return true;
  }
}

function readBoundedScript(node, state) {
  const text = node.textContent || '';
  const size = scriptFits(text, METADATA_LIMITS.jsonLdScriptBytes);
  if (!size.fits || state.jsonLdBytes + size.bytes > METADATA_LIMITS.jsonLdPageBytes) {
    state.truncatedJson = true;
    return null;
  }
  state.jsonLdBytes += size.bytes;
  return text;
}

function flattenJsonLd(value, output, depth = 0) {
  if (output.length >= METADATA_LIMITS.jsonLdNodes || depth > 20 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (output.length >= METADATA_LIMITS.jsonLdNodes) break;
      flattenJsonLd(item, output, depth + 1);
    }
    return;
  }
  if (value['@graph']) flattenJsonLd(value['@graph'], output, depth + 1);
  if (value['@type'] || !value['@graph']) output.push(sanitizeJson(value));
}

function resolveReference(value, nodesById) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (typeof value['@id'] === 'string' && nodesById.has(value['@id'])) {
    return { ...nodesById.get(value['@id']), ...value };
  }
  return value;
}

function nameOf(value, nodesById = new Map()) {
  const resolved = resolveReference(Array.isArray(value) ? value[0] : value, nodesById);
  if (typeof resolved === 'string') return cleanText(resolved);
  return cleanText(resolved?.name || resolved?.properties?.name || resolved?.headline || '');
}

function projectNested(value, source) {
  const type = normalizeType(value?.['@type'] || value?.type);
  const name = cleanText(value?.name || value?.properties?.name || '');
  return type || name ? { ...(type ? { type } : {}), ...(name ? { name } : {}), ...(source ? { source } : {}) } : null;
}

function addHint(list, cap, value, seen) {
  if (list.length >= cap || !value) return;
  const key = `${value.source}:${value.type}:${value.name || value.claimReviewed || list.length}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push(value);
}

function addJsonLdHints(nodes, hints) {
  const entitiesSeen = new Set();
  const eventsSeen = new Set();
  const claimsSeen = new Set();
  for (const node of nodes) {
    for (const type of typesOf(node)) {
      const source = 'json-ld';
      if (ENTITY_TYPES.has(type)) {
        addHint(hints.entities, METADATA_LIMITS.entities, { type, name: nameOf(node), source }, entitiesSeen);
      } else if (type === 'Event') {
        addHint(hints.events, METADATA_LIMITS.events, {
          type, name: nameOf(node), startDate: cleanText(node.startDate),
          location: projectNested(node.location), organizer: projectNested(node.organizer), source,
        }, eventsSeen);
      } else if (type === 'ClaimReview') {
        addHint(hints.claims, METADATA_LIMITS.claims, {
          type, claimReviewed: cleanText(node.claimReviewed), author: nameOf(node.author),
          reviewRating: sanitizeJson(node.reviewRating), source,
        }, claimsSeen);
      }
    }
  }
}

function addMicrodataHints(item, hints, seen, depth = 0) {
  if (!item || depth > 20) return;
  const type = item.type;
  const properties = item.properties || {};
  const source = 'microdata';
  if (ENTITY_TYPES.has(type)) {
    addHint(hints.entities, METADATA_LIMITS.entities, { type, name: cleanText(properties.name), source }, seen.entities);
  }
  if (type === 'Event') {
    addHint(hints.events, METADATA_LIMITS.events, {
      type, name: cleanText(properties.name), startDate: cleanText(properties.startDate),
      location: projectNested(properties.location), organizer: projectNested(properties.organizer), source,
    }, seen.events);
  }
  if (type === 'ClaimReview') {
    addHint(hints.claims, METADATA_LIMITS.claims, {
      type, claimReviewed: cleanText(properties.claimReviewed), author: nameOf(properties.author),
      reviewRating: sanitizeJson(properties.reviewRating), source,
    }, seen.claims);
  }
  for (const values of Object.values(properties)) {
    for (const value of Array.isArray(values) ? values : [values]) {
      if (value && typeof value === 'object') addMicrodataHints(value, hints, seen, depth + 1);
    }
  }
}

function readMicrodataRoots(roots, walker, baseUrl, styleOf) {
  const output = [];
  const state = { items: 0 };

  function propertyValue(element) {
    if (isHidden(element, styleOf)) return null;
    const tag = element.localName?.toLowerCase();
    if (['img', 'picture', 'source', 'video', 'audio', 'iframe', 'embed', 'object', 'link', 'input', 'textarea'].includes(tag)) return null;
    if (element.hasAttribute('itemscope')) return readItem(element);
    if (tag === 'meta') return cleanText(element.getAttribute('content') || '');
    if (tag === 'time') return cleanText(element.getAttribute('datetime') || element.textContent || '');
    if (tag === 'a') return resolveHttpUrl(element.getAttribute('href'), baseUrl);
    if (tag === 'data') return cleanText(element.getAttribute('value') || element.textContent || '');
    if (element.hasAttribute('contenteditable')) return null;
    return cleanText(element.textContent || '');
  }

  function assign(properties, key, value) {
    if (!safeKey(key) || value === null || value === '' || value === undefined) return;
    if (Object.hasOwn(properties, key)) {
      if (!Array.isArray(properties[key])) properties[key] = [properties[key]];
      properties[key].push(value);
    } else {
      properties[key] = value;
    }
  }

  function readItem(root) {
    if (state.items >= METADATA_LIMITS.microdataItems) return null;
    state.items += 1;
    const item = { type: normalizeType(root.getAttribute('itemtype')) || '', properties: {} };
    let propertyCount = 0;

    function visit(element) {
      if (propertyCount >= METADATA_LIMITS.microdataProperties || walker.stopped()) return;
      let child = element.firstElementChild;
      while (child && propertyCount < METADATA_LIMITS.microdataProperties && !walker.stopped()) {
        const props = (child.getAttribute('itemprop') || '').split(/\s+/).filter(Boolean);
        if (props.length) {
          const value = propertyValue(child);
          for (const key of props) {
            if (propertyCount >= METADATA_LIMITS.microdataProperties) break;
            assign(item.properties, key, value);
            propertyCount += 1;
          }
          // A nested item is consumed as one value, never walked a second time.
        } else if (!child.hasAttribute('itemscope')) {
          visit(child);
        }
        child = child.nextElementSibling;
      }
    }

    walker.walk(root, () => {}); // account for the root and enforce time/node budget
    visit(root);
    return item;
  }

  for (const root of roots) {
    if (state.items >= METADATA_LIMITS.microdataItems || walker.stopped()) break;
    let parent = root.parentElement;
    let nested = false;
    while (parent) {
      if (parent.hasAttribute?.('itemscope')) { nested = true; break; }
      parent = parent.parentElement;
    }
    if (nested || isHidden(root, styleOf)) continue;
    if (!nested) {
      const item = readItem(root);
      if (item) output.push(item);
    }
  }
  return output;
}

/** Extract bounded, page-supplied metadata. Returned hints are untrusted. */
export function extractMetadata(document, options = {}) {
  const url = options.url || document.location?.href || 'https://example.invalid/';
  const localUrl = /^file:\/\/\//i.test(url) && url.length<=8192 ? url : null;
  const baseUrl = localUrl || resolveHttpUrl(url, url, 8192) || 'https://example.invalid/';
  const styleOf = options.styleOf;
  const walker = makeDomWalker(document, options);
  const scripts = [];
  const metaElements = [];
  const links = [];
  const times = [];
  const headings = [];
  const microdataRoots = [];
  let titleElement = null;

  walker.walk(document.documentElement, (element) => {
    const tag = element.localName?.toLowerCase();
    if (tag === 'script' && /^application\/ld\+json(?:\s*;|\s*$)/i.test(element.getAttribute('type') || '')) scripts.push(element);
    else if (tag === 'meta') metaElements.push(element);
    else if (tag === 'link') links.push(element);
    else if (tag === 'time') times.push(element);
    else if (tag === 'h1') headings.push(element);
    else if (tag === 'title') titleElement ||= element;
    if (element.hasAttribute?.('itemscope')) microdataRoots.push(element);
  });

  const state = { jsonLdBytes: 0, truncatedJson: false };
  const jsonLd = [];
  for (const script of scripts) {
    if (jsonLd.length >= METADATA_LIMITS.jsonLdNodes) {state.truncatedJson=true;break;}
    const text = readBoundedScript(script, state);
    if (text === null) continue;
    try {
      flattenJsonLd(JSON.parse(text), jsonLd);
    } catch {
      // Page JSON is data only: malformed JSON is ignored, never evaluated.
    }
  }

  if(state.truncatedJson) options.onWarning?.('structured-metadata-limit-reached');
  const openGraph = {};
  let standardDescription = '';
  let standardAuthor = '';
  for (const meta of metaElements) {
    const key = (meta.getAttribute('property') || meta.getAttribute('name') || '').toLowerCase();
    const content = cleanText(meta.getAttribute('content') || '');
    if (KNOWN_META.has(key) && safeKey(key) && !Object.hasOwn(openGraph, key)) openGraph[key] = content;
    if (key === 'description' && !standardDescription) standardDescription = content;
    if (key === 'author' && !standardAuthor) standardAuthor = content;
  }

  const nodesById = new Map(jsonLd.filter((node) => typeof node['@id'] === 'string').map((node) => [node['@id'], node]));
  const articleNode = jsonLd.find((node) => typesOf(node).some((type) => ARTICLE_TYPES.includes(type) || ['DiscussionForumPosting', 'SocialMediaPosting'].includes(type)));
  const firstArticleType = articleNode && typesOf(articleNode).find((type) => [...ARTICLE_TYPES, 'DiscussionForumPosting', 'SocialMediaPosting'].includes(type));

  let canonicalUrl = null;
  for (const link of links) {
    const rel = (link.getAttribute('rel') || '').toLowerCase().split(/\s+/);
    if (rel.includes('canonical')) {
      canonicalUrl = resolveHttpUrl(link.getAttribute('href'), baseUrl, 8192);
      if (canonicalUrl) break;
    }
  }

  const firstTime = times.find((time) => !isHidden(time, styleOf));
  const timeDatetime = cleanText(firstTime?.getAttribute('datetime') || '');
  const firstHeading = headings.find((heading) => !isHidden(heading, styleOf));
  const jsonTitle = nameOf(articleNode?.headline || articleNode?.name, nodesById);
  const title = jsonTitle || openGraph['og:title'] || cleanText(titleElement?.textContent || '') || cleanText(firstHeading?.textContent || '');
  const author = nameOf(articleNode?.author, nodesById) || openGraph['article:author'] || standardAuthor || null;
  const publisher = resolveReference(articleNode?.publisher, nodesById);
  const description = cleanText(articleNode?.description || '') || openGraph['og:description'] || standardDescription || null;
  const ogImage = resolveHttpUrl(openGraph['og:image'], baseUrl);
  const microdata = readMicrodataRoots(microdataRoots, walker, baseUrl, styleOf);
  const analysisHints = { entities: [], events: [], claims: [] };
  addJsonLdHints(jsonLd, analysisHints);
  const seen = { entities: new Set(), events: new Set(), claims: new Set() };
  for (const item of microdata) addMicrodataHints(item, analysisHints, seen);

  let sourceType = 'other';
  if (firstArticleType === 'BlogPosting') sourceType = 'blog';
  else if (firstArticleType === 'DiscussionForumPosting') sourceType = 'forum';
  else if (firstArticleType === 'SocialMediaPosting') sourceType = 'social';
  else if (firstArticleType) sourceType = 'news';

  return {
    url: baseUrl,
    canonicalUrl,
    title,
    lang: cleanText(document.documentElement?.getAttribute('lang') || '', 100),
    siteName: nameOf(publisher, nodesById) || openGraph['og:site_name'] || null,
    author,
    publishedAt: cleanText(articleNode?.datePublished || '') || openGraph['article:published_time'] || timeDatetime || null,
    modifiedAt: cleanText(articleNode?.dateModified || '') || openGraph['article:modified_time'] || null,
    description,
    sourceType,
    image: ogImage ? { url: ogImage, alt: openGraph['og:image:alt'] || '' } : null,
    metadata: { openGraph, jsonLd, microdata },
    analysisHints,
  };
}

export default extractMetadata;
