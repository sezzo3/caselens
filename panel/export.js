import { toClaimMatrix, toCoMentions } from '../src/adapters.js';
import { safeEvidenceUrl } from '../src/source-url.js';

export const EXPORT_WARNING = 'Exports are unencrypted and are not removed by Clear case.';

const SVG_ELEMENTS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'title', 'desc',
]);

// Presentation and geometry only. Links, event handlers, inline styles and custom
// data attributes are deliberately excluded from static exports.
const SVG_ATTRIBUTES = new Set([
  'xmlns', 'class', 'role', 'aria-label',
  'width', 'height', 'viewbox', 'preserveaspectratio',
  'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'dx', 'dy', 'd', 'points', 'transform', 'rotate', 'textlength', 'lengthadjust',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'opacity',
  'text-anchor', 'dominant-baseline', 'font-family', 'font-size', 'font-weight', 'font-style',
]);

export function sanitizeCaseName(value) {
  return String(value || 'case').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/[-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'case';
}

// Keep reference IDs for internal validation and merging, not in user-visible output.
export function formatPublicJson(value) {
  return JSON.stringify(value, (key, item) => {
    if (/^(?:block_ids?|blockIds?)$/.test(key)) return undefined;
    if (/^(?:url|sourceUrl|canonicalUrl)$/.test(key) && typeof item === 'string') return safeEvidenceUrl(item) ?? undefined;
    if (key === 'blocks' && Array.isArray(item)) {
      return item.map(block => {
        if (!block || typeof block !== 'object' || Array.isArray(block)) return block;
        const { id: _internalId, ...passage } = block;
        return passage;
      });
    }
    return item;
  }, 2);
}

export function serializeCase(caseRecord) {
  return `${formatPublicJson(caseRecord)}\n`;
}

export function serializeSvg(svg, options = {}) {
  const Serializer = options.XMLSerializer || globalThis.XMLSerializer;
  if (!Serializer) throw new Error('XMLSerializer is unavailable');
  const clone = svg.cloneNode(true);
  for (const element of [clone, ...clone.querySelectorAll('*')]) {
    if (!SVG_ELEMENTS.has(element.localName.toLowerCase())) element.remove();
  }
  for (const element of [clone, ...clone.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (!SVG_ATTRIBUTES.has(name) || /url\s*\(|javascript\s*:/i.test(attribute.value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const serialized = new Serializer().serializeToString(clone);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${EXPORT_WARNING} -->\n${serialized}`;
}

function textElement(document, tag, text = '', className = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = String(text);
  return element;
}

function htmlDocument(document, title) {
  // Build a detached tree so serialization never mutates the live panel document.
  // Detached elements also work in the Node DOM fixture, which has no
  // document.implementation.createHTMLDocument adapter.
  const root = document.createElement('html');
  root.setAttribute('lang', 'en');
  const head = document.createElement('head');
  const body = document.createElement('body');
  root.append(head, body);
  const output = {
    documentElement: root,
    head,
    body,
    createElement: (tag) => document.createElement(tag),
  };
  const charset = output.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const viewport = output.createElement('meta');
  viewport.setAttribute('name', 'viewport');
  viewport.setAttribute('content', 'width=device-width, initial-scale=1');
  const csp = output.createElement('meta');
  csp.setAttribute('http-equiv', 'Content-Security-Policy');
  csp.setAttribute('content', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
  const titleElement = textElement(output, 'title', `CaseLens ${title}`);
  const style = textElement(output, 'style',
    'body{font-family:system-ui,sans-serif;margin:2rem;color:#202731}'
    + 'table{border-collapse:collapse;width:100%}'
    + 'th,td{border:1px solid #aeb8c4;padding:.5rem;text-align:left;vertical-align:top}'
    + '.warning{padding:.75rem;background:#fff3cd}'
    + 'blockquote{border-left:3px solid #b78103;margin-left:0;padding-left:1rem}'
    + 'small{display:block}');
  output.head.append(charset, viewport, csp, titleElement, style);
  output.body.append(
    textElement(output, 'h1', `CaseLens ${title}`),
    textElement(output, 'p', EXPORT_WARNING, 'warning'),
  );
  return output;
}

function appendTable(document, body, className, label, headers, rows) {
  const table = textElement(document, 'table', '', className);
  table.setAttribute('aria-label', label);
  const thead = document.createElement('thead');
  const header = document.createElement('tr');
  for (const value of headers) header.append(textElement(document, 'th', value));
  thead.append(header);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    row.forEach((value, index) => tr.append(textElement(document, index === 0 ? 'th' : 'td', value)));
    tbody.append(tr);
  }
  table.append(thead, tbody);
  body.append(table);
}

function appendEvidence(document, section, evidence) {
  for (const anchor of evidence) {
    const quote = textElement(document, 'blockquote', anchor.quote);
    section.append(quote);
    if (anchor.text) section.append(textElement(document, 'p', anchor.text));
  }
}

function serializeHtml(document, Serializer, title, appendChart) {
  if (!document || !Serializer) throw new Error('DOM document and XMLSerializer are required');
  const output = htmlDocument(document, title);
  appendChart(output, output.body);
  return `<!doctype html>\n${new Serializer().serializeToString(output.documentElement)}`;
}

export function serializeMatrixHtml(analysis, options = {}) {
  const data = toClaimMatrix(analysis);
  return serializeHtml(options.document || globalThis.document,
    options.XMLSerializer || globalThis.XMLSerializer, 'claim matrix', (document, body) => {
      const rows = data.rows.map((row) => [row.name, ...data.columns.map((column) => {
        const claims = data.cells.filter((cell) => cell.rowId === row.id && cell.columnId === column.id);
        return [...new Set(claims.map((claim) => claim.stance))].join(', ') || '—';
      })]);
      appendTable(document, body, 'claim-matrix', 'Claim stance matrix',
        ['Made by \\ About', ...data.columns.map((column) => column.name)], rows);
      const speakers = new Map(data.rows.map((row) => [row.id, row.name]));
      const subjects = new Map(data.columns.map((row) => [row.id, row.name]));
      for (const claim of data.cells) {
        const section = document.createElement('section');
        section.append(
          textElement(document, 'h2', `${claim.claimId}: ${speakers.get(claim.rowId)} → ${subjects.get(claim.columnId)}`),
          textElement(document, 'p', claim.statement),
        );
        appendEvidence(document, section, claim.evidence);
        body.append(section);
      }
    });
}

export function serializeHeatmapHtml(analysis, extraction, options = {}) {
  const data = toCoMentions(analysis, extraction);
  return serializeHtml(options.document || globalThis.document,
    options.XMLSerializer || globalThis.XMLSerializer, 'co-mention heatmap', (document, body) => {
      const rows = data.entities.map((source) => [source.name, ...data.entities.map((target) => {
        if (source.id === target.id) return '—';
        const pair = data.cells.find((cell) => (cell.source === source.id && cell.target === target.id)
          || (cell.source === target.id && cell.target === source.id));
        return pair?.count || 0;
      })]);
      appendTable(document, body, 'heatmap-grid', 'Entity co-mention heatmap',
        ['Entity', ...data.entities.map((entity) => entity.name)], rows);
      const names = new Map(data.entities.map((entity) => [entity.id, entity.name]));
      for (const pair of data.cells) {
        const section = document.createElement('section');
        section.append(textElement(document, 'h2', `${names.get(pair.source)} + ${names.get(pair.target)}: ${pair.count}`));
        appendEvidence(document, section, pair.evidence);
        body.append(section);
      }
    });
}

export function demoFixtureUrls(runtime) {
  const names = ['analysis.json', 'blockmap.json'];
  try {
    if (typeof runtime?.getURL === 'function') {
      return names.map((name) => runtime.getURL(`panel/demo/${name}`));
    }
  } catch {
    // Fall back to the relative packaged path in non-extension development hosts.
  }
  return names.map((name) => new URL(`./demo/${name}`, import.meta.url).href);
}
