import { toEntityGraph, toTimeline, toClaimMatrix, toCoMentions } from '../src/adapters.js';
import { render as renderGraph } from './charts/graph.js';
import { render as renderTimeline } from './charts/timeline.js';
import { render as renderMatrix } from './charts/matrix.js';
import { render as renderHeatmap } from './charts/heatmap.js';
import { createCaseHtml } from './case-html.js';
import { textElement } from './charts/shared.js';
import {
  EXPORT_WARNING, sanitizeCaseName, serializeCase, formatPublicJson, demoFixtureUrls,
} from './export.js';

/** A local inert confirmation card. Deny never dispatches an action. */
export function createConfirmation(host) {
  const doc = host.ownerDocument;
  let resolvePending;
  function finish(allowed) {
    if (!resolvePending) return;
    const resolve = resolvePending; resolvePending = null;
    const remember = allowed && Boolean(host.querySelector('input')?.checked);
    host.replaceChildren(); host.hidden = true; resolve({allowed, remember});
  }
  return { ask(action) {
    finish(false); host.hidden = false; host.replaceChildren();
    host.setAttribute('role', 'dialog'); host.setAttribute('aria-label', 'Confirm analysis');
    host.append(textElement(doc, 'h2', '', 'Send page content?'));
    host.append(textElement(doc, 'pre', '', `Provider: ${action.provider}\nModel: ${action.model}\nDestination: ${action.host}\nApproximate payload: ${action.chars} characters\nApproximate input cost: ${action.cost ? '$'+action.cost.toFixed(6) : 'unknown / local free'} (excludes output and repair)`));
    const label = textElement(doc, 'label', '', 'Remember for this session');
    const input = doc.createElement('input'); input.type = 'checkbox'; label.prepend(input); host.append(label);
    for (const [name, allowed] of [['allow',true],['deny',false]]) {
      const button = textElement(doc, 'button', '', allowed ? 'Allow' : 'Deny'); button.type = 'button'; button.dataset.action = name;
      button.addEventListener('click', () => finish(allowed)); host.append(button);
    }
    return new Promise(resolve => {resolvePending = resolve;});
  }, cancel() { finish(false); } };
}

const TABS = [
  ['entities', 'Entities'], ['timeline', 'Timeline'], ['claims', 'Claims'],
  ['correlations', 'Correlations'], ['raw', 'Raw JSON'],
];

export function createChartView(container, options = {}) {
  const document = container.ownerDocument;
  const window = document.defaultView || globalThis;
  container.replaceChildren();
  const provenance = textElement(document, 'p', 'data-provenance', 'No live analysis. Loading clearly labelled demo data…');
  provenance.setAttribute('role', 'status');
  const resultsTitle = textElement(document, 'h2', 'results-heading', 'Case evidence');
  const resultsHeader = textElement(document, 'header', 'results-header', '');
  resultsHeader.append(resultsTitle, provenance);
  const metrics = textElement(document, 'dl', 'evidence-metrics', '');
  const metricValues = new Map();
  for (const [key, label] of [['entities','Entities'],['events','Events'],['claims','Claims']]) {
    const tile = document.createElement('div');
    const count = textElement(document, 'dd', '', '0');
    tile.append(textElement(document, 'dt', '', label), count);
    metrics.append(tile);
    metricValues.set(key, count);
  }
  const tabs = textElement(document, 'nav', 'chart-tabs', '');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Analysis charts');
  const chartHost = textElement(document, 'section', 'chart-host', '');
  const exportButton = textElement(document, 'button', 'export-case', 'Export case');
  exportButton.type = 'button';
  const rawButton = textElement(document, 'button', 'export-raw', 'Download JSON');
  rawButton.type = 'button';
  rawButton.hidden = true;
  const exportWarning = textElement(document, 'p', 'export-warning', EXPORT_WARNING);
  const exportStatus = textElement(document, 'p', 'export-status', '');
  exportStatus.setAttribute('role', 'status');
  let caseSnapshot = null;
  let analysis = null;
  let extraction = null;
  let active = 'entities';
  let cleanup = () => {};
  let revision = 0;
  let resizeFrame = null;
  let renderedWidth = null;
  const chartWidth = () => Math.max(280, Math.round(chartHost.clientWidth || container.clientWidth || 400));
  let exporting = false;

  function selectTab(id) {
    if (!TABS.some(([tab]) => tab === id)) throw new Error('Unknown chart tab');
    active = id;
    rawButton.hidden = active !== 'raw';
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
    renderedWidth = chartWidth();
    cleanup();
    cleanup = () => {};
    chartHost.replaceChildren();
    if (!analysis) {
      chartHost.append(textElement(document, 'p', 'empty-state', 'No analysis available.'));
      return;
    }
    if ((active === 'entities' || active === 'correlations') && !analysis.entities.length) {
      chartHost.append(textElement(document, 'p', 'empty-state', 'Not enough structured data on this page to chart.'));
      return;
    }
    const width = renderedWidth;
    const sources = new Map((Array.isArray(extraction) ? extraction : extraction?.blocks || []).map(block => [block.id, block]));
    if (active === 'entities') cleanup = renderGraph(chartHost, toEntityGraph(analysis), { width });
    if (active === 'timeline') cleanup = renderTimeline(chartHost, toTimeline(analysis), { width, sources });
    if (active === 'claims') cleanup = renderMatrix(chartHost, toClaimMatrix(analysis), { width, sources });
    if (active === 'correlations') cleanup = renderHeatmap(chartHost, toCoMentions(analysis, extraction), { width });
    if (active === 'raw') {
      const raw = textElement(document, 'pre', 'raw-json', formatPublicJson(analysis));
      raw.setAttribute('role', 'region');
      raw.setAttribute('aria-label', 'Validated analysis raw JSON');
      chartHost.append(raw);
    }
  }

  function setAnalysis(value, blocks, options = {}) {
    revision += 1;
    caseSnapshot = null;
    analysis = value;
    extraction = blocks;
    for (const [key,count] of metricValues) count.textContent = String(value?.[key]?.length || 0);
    provenance.classList.toggle('demo', Boolean(options.demo));
    provenance.textContent = options.demo
      ? 'DEMO DATA — canned fixture for chart development; not a live page analysis.'
      : 'Live validated analysis — all chart values come through the analysis adapters.';
    renderActive();
  }

  function setCase(record, blocks) {
    const snapshot = structuredClone(record);
    setAnalysis(snapshot, structuredClone(blocks));
    caseSnapshot = snapshot;
    provenance.textContent = `Case: ${snapshot.name} — ${snapshot.analyses.length} saved analyses. Evidence quotes only.`;
  }

  async function showDemo() {
    const requestedRevision = revision;
    provenance.textContent = 'Loading demo data…';
    try {
      const [analysisUrl, blockUrl] = demoFixtureUrls(options.runtime || globalThis.chrome?.runtime);
      const [analysisResponse, blockResponse] = await Promise.all([
        fetch(analysisUrl), fetch(blockUrl),
      ]);
      if (!analysisResponse.ok || !blockResponse.ok) throw new Error('Demo fixtures could not be loaded');
      const [demoAnalysis, demoBlocks] = await Promise.all([analysisResponse.json(), blockResponse.json()]);
      if (revision === requestedRevision) setAnalysis(demoAnalysis, demoBlocks, { demo: true });
    } catch (error) {
      if (revision === requestedRevision) provenance.textContent = `Demo unavailable: ${error.message}`;
    }
  }

  async function downloadFile(filename, contents, type) {
    const downloads = options.chrome?.downloads || globalThis.chrome?.downloads;
    if (!downloads) throw new Error('chrome.downloads is unavailable');
    const BlobConstructor = options.Blob || globalThis.Blob || window.Blob;
    const urlApi = options.URL || (window.URL?.createObjectURL ? window.URL : globalThis.URL);
    const blob = typeof contents === 'string' ? new BlobConstructor([contents], { type }) : contents;
    const url = urlApi.createObjectURL(blob);
    try {
      await downloads.download({ url, filename });
    } finally {
      urlApi.revokeObjectURL(url);
    }
  }

  async function exportFile(raw) {
    if (exporting) return;
    exporting = true;
    exportButton.disabled = rawButton.disabled = true;
    exportStatus.textContent = raw ? 'Preparing JSON…' : 'Preparing case report…';
    try {
      if (!caseSnapshot) throw new Error('Select a real case before exporting; demo data is separate.');
      const caseRecord = caseSnapshot;
      const sourceSnapshot = extraction;
      const date = options.now ? options.now() : new Date();
      const basename = `case-${sanitizeCaseName(caseRecord.name)}-${date.toISOString().slice(0, 10)}`;
      if (raw) await downloadFile(`${basename}.json`,serializeCase(caseRecord),'application/json');
      else {
        await downloadFile(`${basename}.html`,createCaseHtml(caseRecord,sourceSnapshot,{date}),'text/html');
      }
      exportStatus.textContent = `${raw ? 'JSON' : 'Case report'} downloaded. ${EXPORT_WARNING}`;
    } catch (error) {
      exportStatus.textContent = `Export failed: ${error.message}`;
    } finally {
      exporting = false;
      exportButton.disabled = rawButton.disabled = false;
    }
  }

  const exportCase = () => exportFile(false);
  const exportRawCase = () => exportFile(true);
  exportButton.addEventListener('click', exportCase);
  rawButton.addEventListener('click', exportRawCase);

  const resize = () => {
    if (resizeFrame !== null || !analysis || active === 'raw' || chartWidth() === renderedWidth) return;
    const schedule = window.requestAnimationFrame || ((callback) => setTimeout(callback, 0));
    resizeFrame = schedule(() => {
      resizeFrame = null;
      if (analysis && active !== 'raw' && chartWidth() !== renderedWidth) renderActive();
    });
  };
  window.addEventListener?.('resize', resize);
  const Observer = options.ResizeObserver || window.ResizeObserver || globalThis.ResizeObserver;
  const observer = Observer ? new Observer(resize) : null;
  const exportActions = textElement(document, 'div', 'export-actions', '');
  exportActions.append(exportButton, rawButton);
  const exportShelf = textElement(document, 'footer', 'export-shelf', '');
  exportShelf.append(exportActions, exportWarning, exportStatus);
  container.append(resultsHeader, metrics, tabs, chartHost, exportShelf);
  observer?.observe(container);
  renderActive();
  return {
    setAnalysis, setCase, showDemo, selectTab, exportCase, exportRawCase,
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
export function renderFailure(host, failure, openOptions, retryFocused) {
  const doc = host.ownerDocument;
  host.replaceChildren(textElement(doc, 'p', 'error-state', failure.error || 'Analysis failed.'));
  if (failure.code === 'PROVIDER_TIMEOUT') {
    host.append(textElement(doc, 'p', 'muted', retryFocused
      ? 'Try a smaller sample of the same page, or select a faster model in Provider options.'
      : 'Try a faster model in Provider options. The provider may still count the timed-out request.'));
    if (retryFocused) {
      const retry = textElement(doc, 'button', '', 'Retry with smaller sample');
      retry.type = 'button';
      retry.addEventListener('click', retryFocused, {once:true});
      host.append(retry);
    }
  }
  if (failure.code === 'PROVIDER_TIMEOUT' || /Set your LLM key in options/i.test(failure.error || '')) {
    const button = textElement(doc, 'button', '', 'Open provider options');
    button.type = 'button'; button.addEventListener('click', openOptions); host.append(button);
  }
  for (const [label, value] of [['Raw model output (untrusted)', failure.rawOutput], ['Scraped text', failure.extraction?.text]]) {
    if (value === undefined) continue;
    const details = doc.createElement('details');
    let preview;
    if (label === 'Scraped text') {
      preview = String(value).replace(/^\[(?:b\d+)(?:\|[^\]\r\n]*)?\]\s*/gm, '');
    } else {
      try {
        preview = formatPublicJson(JSON.parse(String(value).trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')));
      } catch {
        preview = 'The model did not return readable JSON.';
      }
    }
    details.append(textElement(doc, 'summary', '', label), textElement(doc, 'pre', '', preview)); host.append(details);
  }
}

