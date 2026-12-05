import { toEntityGraph, toTimeline, toClaimMatrix, toCoMentions } from '../src/adapters.js';
import { render as renderGraph } from './charts/graph.js';
import { render as renderTimeline } from './charts/timeline.js';
import { render as renderMatrix } from './charts/matrix.js';
import { render as renderHeatmap } from './charts/heatmap.js';
import { textElement } from './charts/shared.js';

const TABS = [
  ['entities', 'Entities'], ['timeline', 'Timeline'], ['claims', 'Claims'],
  ['correlations', 'Correlations'], ['raw', 'Raw JSON'],
];

export function createChartView(container) {
  const document = container.ownerDocument;
  const window = document.defaultView || globalThis;
  container.replaceChildren();
  const provenance = textElement(document, 'p', 'data-provenance', 'No live analysis. Loading clearly labelled demo data…');
  provenance.setAttribute('role', 'status');
  const tabs = textElement(document, 'nav', 'chart-tabs', '');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Analysis charts');
  const chartHost = textElement(document, 'section', 'chart-host', '');
  let analysis = null;
  let extraction = null;
  let active = 'entities';
  let cleanup = () => {};
  let revision = 0;
  let resizeFrame = null;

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

  const resize = () => {
    if (resizeFrame !== null) return;
    const schedule = window.requestAnimationFrame || ((callback) => setTimeout(callback, 0));
    resizeFrame = schedule(() => { resizeFrame = null; renderActive(); });
  };
  window.addEventListener?.('resize', resize);
  const Observer = window.ResizeObserver || globalThis.ResizeObserver;
  const observer = Observer ? new Observer(resize) : null;
  observer?.observe(container);
  container.append(provenance, tabs, chartHost);
  renderActive();
  return {
    setAnalysis, showDemo, selectTab,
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
