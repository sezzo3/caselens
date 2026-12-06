import { clearCase, listCases } from '../src/store.js';
import { createChartView, renderFailure, createConfirmation } from './view.js';
import { createBridgeView } from './bridge-view.js';

let bridgeView;
async function bridgeMessage(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error('Bridge unavailable');
  return response.result;
}
const bridgeSettings = await chrome.storage.local.get(['ssh', 'provider', 'bridge', 'allowedTools']);
bridgeView = createBridgeView(document.querySelector('#bridge-view'), {
  request: (method, params) => bridgeMessage({ type: 'BRIDGE_RPC', method, params }),
  connect: async () => {
    const result = await bridgeMessage({ type: 'BRIDGE_CONNECT' }); bridgeView.setStatus(result.status);
  },
}, { ssh: bridgeSettings.ssh, allowedTools:bridgeSettings.allowedTools || [],
  saveAllowedTools: allowedTools => chrome.storage.local.set({allowedTools}),
});
if (bridgeSettings.bridge?.enabled || bridgeSettings.provider === 'ssh') {
  try {
    const result = await bridgeMessage({ type: 'BRIDGE_CONNECT' });
    bridgeView.setStatus(result.status); await bridgeView.refresh();
  } catch { bridgeView.setStatus('error'); }
}
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.type === 'BRIDGE_STATUS') bridgeView.setStatus(message.status);
});

chrome.storage.onChanged.addListener((changes,area) => { if (area === 'local' && changes.allowedTools) bridgeView.setAllowedTools(changes.allowedTools.newValue); });
const confirmation = createConfirmation(document.querySelector('#analysis-confirmation'));
const chartView = createChartView(document.querySelector('#chart-view'));
chartView.showDemo();
const status = document.querySelector('#status');
const analyse = document.querySelector('#analyse-button');
const start = document.querySelector('#start-capture');
const stop = document.querySelector('#stop-capture');
const mode = document.querySelector('#capture-mode');
const progress = document.querySelector('#capture-progress');
const preview = document.querySelector('#extraction-preview');
const previewContent = document.querySelector('#preview-content');

function capturing(active) {
  analyse.disabled = active;
  start.disabled = active;
  stop.disabled = !active;
  mode.disabled = active;
  progress.hidden = !active;
}

function summary(result) {
  const pages = result.kind === 'html-multipage' ? result.pages : [result];
  const blocks = pages.reduce((total, page) => total + (page.blocks || []).length, 0);
  const tables = pages.reduce((total, page) => total + (page.tables || []).length, 0);
  const recordSets = pages.reduce((total, page) => total + (page.recordSets || []).length, 0);
  const rows = pages.reduce((total, page) => total + (page.recordSets || []).reduce((sum, set) => sum + set.rows.length, 0), 0);
  const pageCount = result.kind === 'pdf'
    ? new Set(result.blocks.map((block) => block.pageNumber)).size
    : pages.length;
  const first = pages[0] || {};
  const strategy = result.kind === 'html-multipage' ? 'multipage' : first.extraction?.strategy || 'unknown';
  const confidence = first.extraction?.confidence || 'low';
  const warnings = Array.from(new Set([
    ...(result.warnings || []),
    ...pages.flatMap((page) => page.extraction?.warnings || []),
  ]));
  const truncated = Boolean(result.truncated || pages.some((page) => page.truncated));
  return `${strategy}/${confidence}; pages=${pageCount}; blocks=${blocks}; chars=${result.text.length}; tables=${tables}; records=${recordSets} (${rows} rows); truncated=${truncated}; warnings=${warnings.join(', ') || 'none'}`;
}

function renderAnalysis(result) {
  status.textContent = `Analysis complete: ${result.analysis.entities.length} entities, ${result.analysis.events.length} events, ${result.analysis.claims.length} claims. ${summary(result.extraction)}`;
  previewContent.textContent = JSON.stringify(result.analysis, null, 2);
  preview.hidden = false;
  chartView.setAnalysis(result.analysis, result.extraction, { demo: false });
}

function renderExtraction(result) {
  status.textContent = summary(result);
  const pages = result.kind === 'html-multipage' ? result.pages : [result];
  previewContent.textContent = JSON.stringify({
    url: result.url,
    kind: result.kind,
    capture: result.capture,
    pages: pages.map((page) => ({
      url: page.url,
      title: page.title,
      metadata: page.metadata,
      analysisHints: page.analysisHints,
      tables: page.tables,
      recordSets: page.recordSets,
    })),
  }, null, 2);
  preview.hidden = false;
}

let analysisGeneration = 0;
analyse.addEventListener('click', async () => {
  const generation = ++analysisGeneration;
  analyse.disabled = true;
  preview.hidden = true;
  previewContent.textContent = '';
  status.textContent = 'Analysing active tab…';
  try {
    const prepared = await chrome.runtime.sendMessage({ type: 'PREPARE_ANALYSIS', toolContext: bridgeView.takeContext() });
    if (generation !== analysisGeneration) return;
    if (!prepared?.ok) { renderFailure(previewContent,prepared || {error:'Could not prepare analysis'},()=>chrome.runtime.openOptionsPage()); preview.hidden=false; status.textContent='Analysis could not start.'; return; }
    const approval = prepared.result.required ? await confirmation.ask(prepared.result) : {allowed:true,remember:false};
    const response = await chrome.runtime.sendMessage({ type:'ANALYSE_ACTIVE_TAB', id:prepared.result.id, ...approval });
    if (generation !== analysisGeneration) return;
    if (!approval.allowed) { status.textContent='Analysis cancelled. No page data sent.'; return; }
    if (!response?.ok) { renderFailure(previewContent, response || {error:'Unknown error'}, () => chrome.runtime.openOptionsPage()); preview.hidden = false; status.textContent = 'Analysis could not complete.'; return; }
    response.result.analysis ? renderAnalysis(response.result) : renderExtraction(response.result);
  } catch (error) {
    if (generation !== analysisGeneration) return;
    status.textContent = `Analysis failed: ${error.message}`;
  } finally {
    analyse.disabled = false;
  }
});

document.querySelector('#options-button').addEventListener('click', () => chrome.runtime.openOptionsPage());

start.addEventListener('click', async () => {
  capturing(true);
  status.textContent = 'Capture started';
  const response = await chrome.runtime.sendMessage({ type: 'START_CAPTURE', mode: mode.value });
  capturing(false);
  if (response?.ok) {
    renderExtraction(response.result);
    status.textContent += `; stop=${response.result.capture.stopReason || 'complete'}`;
  } else {
    status.textContent = `Capture failed: ${response?.error || 'unknown error'}`;
  }
});

stop.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' });
  capturing(false);
  status.textContent = 'Capture cancelled';
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'CAPTURE_PROGRESS') return;
  const capture = message.capture;
  progress.max = capture.mode === 'pagination' ? capture.caps.maxPages : capture.caps.maxRows;
  progress.value = capture.progress;
  status.textContent = `Capture ${capture.progress} ${capture.mode === 'pagination' ? 'pages' : 'rows'}`;
});

console.log('panel ready');
const caseSelector = document.querySelector('#case-selector');
for (const record of await listCases()) {
  const option = document.createElement('option'); option.value = record.id; option.textContent = record.name; caseSelector.append(option);
}
document.querySelector('#clear-case').addEventListener('click', async () => {
  analysisGeneration++; confirmation.cancel(); bridgeView.clearContext();
  await chrome.runtime.sendMessage({type:'CANCEL_ANALYSIS'});
  if (caseSelector.value) await clearCase(caseSelector.value);
  if (caseSelector.value) caseSelector.querySelector(`option[value="${CSS.escape(caseSelector.value)}"]`)?.remove();
  caseSelector.value = ''; previewContent.replaceChildren(); preview.hidden = true;
  confirmation.cancel(); chartView.setAnalysis(null,null); status.textContent = 'Case cleared. Downloaded exports are not removed.';
});

