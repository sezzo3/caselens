import { toEntityGraph, toTimeline, toClaimMatrix, toCoMentions } from '../src/adapters.js';
import { getCase } from '../src/store.js';
import { render as renderGraph } from './charts/graph.js';
import { render as renderTimeline } from './charts/timeline.js';
import { render as renderMatrix } from './charts/matrix.js';
import { render as renderHeatmap } from './charts/heatmap.js';
import { textElement } from './charts/shared.js';

const TABS = [
  ['entities', 'Entities'], ['timeline', 'Timeline'], ['claims', 'Claims'],
  ['correlations', 'Correlations'], ['raw', 'Raw JSON'],
];

const EXPORT_WARNING = 'Exports are unencrypted and are not removed by Clear case.';

function safeCaseName(value) {
  return String(value || 'case').normalize('NFKC')
    .replace(/\.{2,}/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80) || 'case';
}

function staticSvg(svg, window) {
  const clone = svg.cloneNode(true);
  const forbidden = new Set([
    'script', 'foreignobject', 'iframe', 'object', 'embed', 'image', 'use',
    'audio', 'video', 'link', 'style', 'animate', 'animatemotion', 'animatetransform', 'set', 'discard',
  ]);
  for (const element of [...clone.querySelectorAll('*')]) {
    if (forbidden.has(element.localName.toLowerCase())) element.remove();
  }
  for (const element of [clone, ...clone.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value;
      if (name.startsWith('on') || name === 'href' || name.endsWith(':href') || name === 'src'
        || name === 'style' || /url\s*\(/i.test(value)) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const Serializer = window.XMLSerializer || globalThis.XMLSerializer;
  const serialized = Serializer ? new Serializer().serializeToString(clone) : clone.toString();
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${EXPORT_WARNING} -->\n${serialized}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function evidenceHtml(evidence) {
  return evidence.map((anchor) => `<blockquote>${escapeHtml(anchor.quote)}`
    + `<small>Block ${escapeHtml(anchor.block_id)}</small></blockquote>`
    + (anchor.text ? `<p>${escapeHtml(anchor.text)}</p>` : '')).join('');
}

function staticHtml(title, table, details) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'">'
    + `<title>CaseLens ${escapeHtml(title)}</title>`
    + '<style>body{font-family:system-ui,sans-serif;margin:2rem;color:#202731}table{border-collapse:collapse;width:100%}'
    + 'th,td{border:1px solid #aeb8c4;padding:.5rem;text-align:left;vertical-align:top}'
    + '.warning{padding:.75rem;background:#fff3cd}blockquote{border-left:3px solid #b78103;margin-left:0;padding-left:1rem}'
    + 'small{display:block}</style></head><body>'
    + `<h1>CaseLens ${escapeHtml(title)}</h1><p class="warning">${EXPORT_WARNING}</p>`
    + `${table}${details}</body></html>`;
}

function tableHtml(className, label, headers, rows) {
  const head = headers.map((value) => `<th>${escapeHtml(value)}</th>`).join('');
  const body = rows.map((row) => `<tr>${row.map((value, index) => {
    const tag = index === 0 ? 'th' : 'td';
    return `<${tag}>${escapeHtml(value)}</${tag}>`;
  }).join('')}</tr>`).join('');
  return `<table class="${className}" aria-label="${escapeHtml(label)}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function matrixHtml(analysis) {
  const data = toClaimMatrix(analysis);
  const rows = data.rows.map((row) => [row.name, ...data.columns.map((column) => {
    const claims = data.cells.filter((cell) => cell.rowId === row.id && cell.columnId === column.id);
    return [...new Set(claims.map((claim) => claim.stance))].join(', ') || '—';
  })]);
  const names = new Map(data.rows.map((row) => [row.id, row.name]));
  const details = data.cells.map((claim) => `<section><h2>${escapeHtml(claim.claimId)}: `
    + `${escapeHtml(names.get(claim.rowId))} → ${escapeHtml(names.get(claim.columnId))}</h2>`
    + `<p>${escapeHtml(claim.statement)}</p>${evidenceHtml(claim.evidence)}</section>`).join('');
  return staticHtml('claim matrix', tableHtml('claim-matrix', 'Claim stance matrix',
    ['Made by \ About', ...data.columns.map((column) => column.name)], rows), details);
}

function heatmapHtml(analysis, extraction) {
  const data = toCoMentions(analysis, extraction);
  const names = new Map(data.entities.map((entity) => [entity.id, entity.name]));
  const rows = data.entities.map((source) => [source.name, ...data.entities.map((target) => {
    if (source.id === target.id) return '—';
    const pair = data.cells.find((cell) => (cell.source === source.id && cell.target === target.id)
      || (cell.source === target.id && cell.target === source.id));
    return pair?.count || 0;
  })]);
  const details = data.cells.map((pair) => `<section><h2>${escapeHtml(names.get(pair.source))} + `
    + `${escapeHtml(names.get(pair.target))}: ${pair.count}</h2>${evidenceHtml(pair.evidence)}</section>`).join('');
  return staticHtml('co-mention heatmap', tableHtml('heatmap-grid', 'Entity co-mention heatmap',
    ['Entity', ...data.entities.map((entity) => entity.name)], rows), details);
}

export function createChartView(container, options = {}) {
  const document = container.ownerDocument;
  const window = document.defaultView || globalThis;
  container.replaceChildren();
  const provenance = textElement(document, 'p', 'data-provenance', 'No live analysis. Loading clearly labelled demo data…');
  provenance.setAttribute('role', 'status');
  const tabs = textElement(document, 'nav', 'chart-tabs', '');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Analysis charts');
  const chartHost = textElement(document, 'section', 'chart-host', '');
  const exportButton = textElement(document, 'button', 'export-case', 'Export case');
  exportButton.type = 'button';
  const exportWarning = textElement(document, 'p', 'export-warning', EXPORT_WARNING);
  const exportStatus = textElement(document, 'p', 'export-status', '');
  exportStatus.setAttribute('role', 'status');
  let analysis = null;
  let extraction = null;
  let active = 'entities';
  let cleanup = () => {};
  let revision = 0;
  let resizeFrame = null;
  let exporting = false;

  function selectTab(id) {
    if (!TABS.some(([tab]) => tab === id)) throw new Error('Unknown chart tab');
    active = id;
    for (const button of tabs.querySelectorAll('button')) {
      const selected = button.dataset.tab === id;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    renderActive();
  }

  for (const [id, label] of TABS) {
    const button = textElement(document, 'button', '', label);
    button.type = 'button';
    button.dataset.tab = id;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(id === active));
    button.tabIndex = id === active ? 0 : -1;
    button.addEventListener('click', () => selectTab(id));
    tabs.append(button);
  }

  function renderActive() {
    cleanup();
    cleanup = () => {};
    chartHost.replaceChildren();
    if (!analysis) {
      chartHost.append(textElement(document, 'p', 'empty-state', 'No analysis available.'));
      return;
    }
    const width = Math.max(280, chartHost.clientWidth || container.clientWidth || 400);
    if (active === 'entities') cleanup = renderGraph(chartHost, toEntityGraph(analysis), { width });
    if (active === 'timeline') cleanup = renderTimeline(chartHost, toTimeline(analysis), { width });
    if (active === 'claims') cleanup = renderMatrix(chartHost, toClaimMatrix(analysis), { width });
    if (active === 'correlations') cleanup = renderHeatmap(chartHost, toCoMentions(analysis, extraction), { width });
    if (active === 'raw') {
      const raw = textElement(document, 'pre', 'raw-json', JSON.stringify(analysis, null, 2));
      raw.setAttribute('role', 'region');
      raw.setAttribute('aria-label', 'Validated analysis raw JSON');
      chartHost.append(raw);
    }
  }

  function setAnalysis(value, blocks, options = {}) {
    revision += 1;
    analysis = value;
    extraction = blocks;
    provenance.classList.toggle('demo', Boolean(options.demo));
    provenance.textContent = options.demo
      ? 'DEMO DATA — canned fixture for chart development; not a live page analysis.'
      : 'Live validated analysis — all chart values come through the analysis adapters.';
    renderActive();
  }

  async function showDemo() {
    const requestedRevision = revision;
    provenance.textContent = 'Loading demo data…';
    try {
      const [analysisResponse, blockResponse] = await Promise.all([
        fetch(new URL('../tests/fixtures/analysis.json', import.meta.url)),
        fetch(new URL('../tests/fixtures/blockmap.json', import.meta.url)),
      ]);
      if (!analysisResponse.ok || !blockResponse.ok) throw new Error('Demo fixtures could not be loaded');
      const [demoAnalysis, demoBlocks] = await Promise.all([analysisResponse.json(), blockResponse.json()]);
      if (revision === requestedRevision) setAnalysis(demoAnalysis, demoBlocks, { demo: true });
    } catch (error) {
      if (revision === requestedRevision) provenance.textContent = `Demo unavailable: ${error.message}`;
    }
  }

  async function downloadText(filename, text, type) {
    const downloads = options.chrome?.downloads || globalThis.chrome?.downloads;
    if (!downloads) throw new Error('chrome.downloads is unavailable');
    const BlobConstructor = options.Blob || globalThis.Blob || window.Blob;
    const urlApi = options.URL || (window.URL?.createObjectURL ? window.URL : globalThis.URL);
    const url = urlApi.createObjectURL(new BlobConstructor([text], { type }));
    try {
      await downloads.download({ url, filename });
    } finally {
      urlApi.revokeObjectURL(url);
    }
  }

  async function exportCase() {
    if (exporting) return;
    exporting = true;
    exportButton.disabled = true;
    exportStatus.textContent = 'Preparing export…';
    try {
      const caseId = options.caseId || document.querySelector('#case-selector')?.value;
      if (!caseId) throw new Error('Select a case before exporting.');
      const caseRecord = await (options.getCase || getCase)(caseId);
      const date = (options.now ? options.now() : new Date()).toISOString().slice(0, 10);
      const basename = `case-${safeCaseName(caseRecord.name)}-${date}`;
      await downloadText(`${basename}.json`, `${JSON.stringify(caseRecord, null, 2)}\n`, 'application/json');
      if (active === 'entities' || active === 'timeline') {
        const svg = chartHost.querySelector('svg');
        if (!svg) throw new Error('The active chart has no SVG to export.');
        await downloadText(`${basename}-${active}.svg`, staticSvg(svg, window), 'image/svg+xml');
      }
      if (active === 'claims') {
        await downloadText(`${basename}-claims.html`, matrixHtml(analysis), 'text/html');
      }
      if (active === 'correlations') {
        await downloadText(`${basename}-correlations.html`, heatmapHtml(analysis, extraction), 'text/html');
      }
      exportStatus.textContent = `Export downloaded. ${EXPORT_WARNING}`;
    } catch (error) {
      exportStatus.textContent = `Export failed: ${error.message}`;
    } finally {
      exporting = false;
      exportButton.disabled = false;
    }
  }

  exportButton.addEventListener('click', exportCase);

  const resize = () => {
    if (resizeFrame !== null) return;
    const schedule = window.requestAnimationFrame || ((callback) => setTimeout(callback, 0));
    resizeFrame = schedule(() => { resizeFrame = null; renderActive(); });
  };
  window.addEventListener?.('resize', resize);
  const Observer = window.ResizeObserver || globalThis.ResizeObserver;
  const observer = Observer ? new Observer(resize) : null;
  observer?.observe(container);
  container.append(provenance, tabs, exportButton, exportWarning, exportStatus, chartHost);
  renderActive();
  return {
    setAnalysis, showDemo, selectTab, exportCase,
    destroy() {
      cleanup();
      observer?.disconnect();
      window.removeEventListener?.('resize', resize);
      if (resizeFrame !== null) {
        (window.cancelAnimationFrame || clearTimeout)(resizeFrame);
      }
      container.replaceChildren();
    },
  };
}
