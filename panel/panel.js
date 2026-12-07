import { analysisDestination } from '../src/confirmation-session.js';
import { runApprovedAnalysis } from './run-analysis.js';
import { createCaseFlow } from './case-flow.js';
import { createChartView, renderFailure } from './view.js';
import { createBridgeView } from './bridge-view.js';
import { formatPublicJson } from './export.js';
import { createPublicSources, reviewablePublicUrl } from './public-sources.js';
import { createAutomatedResearch } from './automated-research.js';
import { PUBLIC_INDEX_ORIGINS, searchPublicIndexes } from '../src/public-index.js';

let bridgeView;
async function bridgeMessage(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error('Bridge unavailable');
  return response.result;
}
const bridgeSettings = await chrome.storage.local.get(['ssh', 'provider', 'bridge']);
bridgeView = createBridgeView(document.querySelector('#bridge-view'), {
  request: (method, params) => bridgeMessage({ type: 'BRIDGE_RPC', method, params }),
  connect: async () => {
    const result = await bridgeMessage({ type: 'BRIDGE_CONNECT' }); bridgeView.setStatus(result.status);
  },
}, { ssh: bridgeSettings.ssh });
if (bridgeSettings.bridge?.enabled || bridgeSettings.provider === 'ssh') {
  try {
    const result = await bridgeMessage({ type: 'BRIDGE_CONNECT' });
    bridgeView.setStatus(result.status); await bridgeView.refresh();
  } catch { bridgeView.setStatus('error'); }
}
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.type === 'BRIDGE_STATUS') bridgeView.setStatus(message.status);
});

const chartView = createChartView(document.querySelector('#chart-view'));

const status = document.querySelector('#status');
const analyse = document.querySelector('#analyse-button');
const start = document.querySelector('#start-capture');
const stop = document.querySelector('#stop-capture');
const mode = document.querySelector('#capture-mode');
const progress = document.querySelector('#capture-progress');
const preview = document.querySelector('#extraction-preview');
const previewContent = document.querySelector('#preview-content');
const extractionSummary = document.querySelector('#extraction-summary');
const clearCaseButton = document.querySelector('#clear-case');
const researchSettings=()=>chrome.storage.local.get(['provider','apiKey','model','baseUrl','ssh']);
const autoResearch=createAutomatedResearch(document.querySelector('#public-research'),{
  readSettings: async()=>{
    const result=await chrome.runtime.sendMessage({type:'RESEARCH_MODEL_SETTINGS'});
    if(!result?.ok)throw new Error(result?.error || 'Could not read the selected model settings.');
    return result.result;
  },
  requestIndexes:()=>chrome.permissions.request({origins:[...PUBLIC_INDEX_ORIGINS]}),
  searchSources:searchPublicIndexes,
  openSource:url=>chrome.tabs.create({url}),
});
const research = createPublicSources(document.querySelector('#public-research'), {
  openTab: url => chrome.tabs.create({url}),
  review: () => runAnalysis(undefined, true),
  save: async ({result,caseId}) => {
    if (caseId !== caseFlow.activeId) throw new Error('The active case changed.');
    analyse.disabled = start.disabled = caseSelector.disabled = newCase.disabled = clearCaseButton.disabled = true;
    try {
      await renderAnalysis(result);
    } finally {
      analyse.disabled = start.disabled = caseSelector.disabled = newCase.disabled = clearCaseButton.disabled = false;
    }
  },
});

function capturing(active) {
  analyse.disabled = active;
  start.disabled = active;
  stop.disabled = !active;
  mode.disabled = active;
  progress.hidden = !active;
  research.setWorking(active);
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

async function renderAnalysis(result) {
  document.querySelector('#clear-case').disabled = true;
  let stored;
  try { stored = await caseFlow.accept(result); }
  finally { document.querySelector('#clear-case').disabled = false; }
  const state = result.discardedFindings > 0
    ? `Partial analysis (${result.discardedFindings} findings omitted because they failed validation)`
    : result.focused ? 'Focused analysis complete (smaller source sample)' : 'Analysis complete';
  const coverage = result.coverage && result.coverage.selected < result.coverage.total
    ? ` Reviewed ${result.coverage.selected} of ${result.coverage.total} captured passages (smaller-sample retry).`
    : result.coverage?.total ? ` Sent all ${result.coverage.total} captured passages.` : '';
  const captureWarning = result.extraction.truncated ? ' The source capture itself stopped at its limit.' : '';
  status.textContent = `${state}. Findings saved to this case.${coverage}${captureWarning}`;
  extractionSummary.textContent = summary(result.extraction);
  extractionSummary.hidden = false;
  previewContent.textContent = formatPublicJson(result.analysis || {entities:stored.entities,relations:stored.relations,events:stored.events,claims:stored.claims});
  preview.hidden = false;

}

function renderExtraction(result) {
  status.textContent = summary(result);
  const pages = result.kind === 'html-multipage' ? result.pages : [result];
  previewContent.textContent = formatPublicJson({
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
  });
  preview.hidden = false;
}

const destinationLabel = document.querySelector('#analysis-destination');
let displayedDestination;
let disclosureRevision = 0;
async function refreshDestination() {
  const revision = ++disclosureRevision;
  displayedDestination = null;
  destinationLabel.textContent = 'your configured AI provider';
  try {
    const settings = await chrome.storage.local.get(['provider','model','baseUrl','ssh']);
    const destination = analysisDestination(settings);
    if (revision !== disclosureRevision) return;
    displayedDestination = destination;
    void researchSettings().then(autoResearch.settingsStatus).catch(()=>autoResearch.settingsStatus(null));
    destinationLabel.textContent = `${destination.host} (${destination.model})`;
  } catch { /* Settings can be incomplete; the panel explains this on Analyse. */ }
}

let analysisGeneration = 0;
let activeAnalysis;
const cancelAnalysis = document.querySelector('#cancel-analysis');
const elapsed = document.querySelector('#analysis-elapsed');
cancelAnalysis.addEventListener('click', () => activeAnalysis?.abort());
document.defaultView?.addEventListener('pagehide', () => { activeAnalysis?.abort(); research.reset(); autoResearch.reset(); });
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && ['provider','apiKey','model','baseUrl','ssh'].some(key => Object.hasOwn(changes,key))) {
    activeAnalysis?.abort();
    autoResearch.reset(); autoResearch.settingsStatus(null);
    void refreshDestination();
  }
});
async function runAnalysis(retryFor, reviewOnly = false) {
  if (analyse.disabled || research.isSaving()) return;
  if (research.hasDraft()) {
    status.textContent = 'Save or discard your public source draft before analysing again.';
    return;
  }
  const caseAtStart = caseFlow.activeId;
  const generation = ++analysisGeneration;
  const controller = new AbortController();
  activeAnalysis = controller;
  research.setWorking(true);
  analyse.disabled = start.disabled = true;
  caseSelector.disabled = newCase.disabled = true;
  cancelAnalysis.hidden = false;
  preview.hidden = true;
  extractionSummary.hidden = true;
  previewContent.textContent = '';
  status.textContent = retryFor ? 'Preparing a smaller sample…' : 'Reading the active page…';
  const destinationAtClick = displayedDestination;
  let job, clock;
  try {
    const prepared = await chrome.runtime.sendMessage({ type: 'PREPARE_ANALYSIS', ...(retryFor ? {retryFor} : reviewOnly ? {} : {toolContext:bridgeView.takeContext()}) });
    if (generation !== analysisGeneration) return;
    controller.signal.throwIfAborted();
    if (!prepared?.ok) { renderFailure(previewContent,prepared || {error:'Could not prepare analysis'},()=>chrome.runtime.openOptionsPage()); preview.hidden=false; preview.open=true; status.textContent='Analysis could not start.'; return; }
    const { provider, model, host, id } = prepared.result;
    if (!destinationAtClick || provider !== destinationAtClick.provider || model !== destinationAtClick.model || host !== destinationAtClick.host) {
      await refreshDestination();
      throw new Error('Check the provider shown next to Analyse and click again. No page data was sent.');
    }
    const claimed = await chrome.runtime.sendMessage({ type:'CLAIM_ANALYSIS', id, allowed:true });
    if (generation !== analysisGeneration) return;
    controller.signal.throwIfAborted();
    if (!claimed?.ok) throw new Error(claimed?.error || 'Analysis approval expired; try again.');
    job = claimed.result;
    if (reviewOnly) {
      reviewablePublicUrl(job.extraction.url);
      if (job.extraction.canonicalUrl) reviewablePublicUrl(job.extraction.canonicalUrl);
    }
    status.textContent = `Waiting for ${job.settings.model || 'the selected model'}… Keep CaseLens open or cancel to stop waiting.`;
    const startedAt = Date.now();
    const tick = () => {
      const seconds = Math.floor((Date.now()-startedAt)/1000);
      elapsed.textContent = `Elapsed: ${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
    };
    tick();
    elapsed.hidden = false;
    clock = setInterval(tick, 1000);
    const result = await runApprovedAnalysis(job,{signal:controller.signal,onProgress:({current,total})=>{
      if (total>1) status.textContent = `Analysing batch ${current} of ${total} with ${job.settings.model || 'the selected model'}…`;
    }});
    if (generation !== analysisGeneration) return;
    controller.signal.throwIfAborted();
    cancelAnalysis.hidden = true;
    if (reviewOnly && caseAtStart === caseFlow.activeId) {
      status.textContent = research.stage(result,caseAtStart)
        ? 'Public source reviewed. Review before saving.'
        : 'No source-backed findings to save.';
    } else if (!reviewOnly) await renderAnalysis(result);
  } catch (error) {
    if (generation !== analysisGeneration) return;
    if (controller.signal.aborted) {
      status.textContent = 'Analysis cancelled. No new analysis was saved.';
      return;
    }
    const timeout = error?.code === 'PROVIDER_TIMEOUT';
    const extraction = job?.extraction;
    renderFailure(previewContent, {error:error.message,code:error.code,rawOutput:error.rawOutput,extraction},
      () => chrome.runtime.openOptionsPage(),
      !retryFor && timeout && extraction?.originTag ? () => runAnalysis(extraction.originTag, reviewOnly) : null);
    preview.hidden = false;
    preview.open = true;
    status.textContent = timeout ? 'Model request timed out.' : 'Analysis could not complete.';
  } finally {
    clearInterval(clock);
    if (activeAnalysis === controller) { activeAnalysis = null; elapsed.hidden = true; }
    if (generation === analysisGeneration) {
      analyse.disabled = start.disabled = false;
      research.setWorking(false);
      caseSelector.disabled = newCase.disabled = false;
      cancelAnalysis.hidden = true;
    }
  }
}
analyse.addEventListener('click', () => runAnalysis());

document.querySelector('#options-button').addEventListener('click', () => chrome.runtime.openOptionsPage());

let captureRequest = null;
function resetPreview() {
  preview.hidden=true;
  preview.open=false;
  extractionSummary.hidden=true;
  previewContent.replaceChildren();
}
start.addEventListener('click', async () => {
  const requestId = captureRequest = crypto.randomUUID();
  resetPreview();
  capturing(true);
  status.textContent = 'Capture started';
  try {
    const response=await chrome.runtime.sendMessage({type:'START_CAPTURE',mode:mode.value,requestId});
    if(captureRequest!==requestId)return;
    if(!response?.ok)throw new Error(response?.error || 'unknown error');
    renderExtraction(response.result);
    status.textContent += `; stop=${response.result.capture.stopReason || 'complete'}`;
  } catch(error) {
    if(captureRequest!==requestId)return;
    resetPreview();
    status.textContent=`Capture failed: ${error.message}`;
  } finally {
    if(captureRequest===requestId) {captureRequest=null;capturing(false);}
  }
});

stop.addEventListener('click', async () => {
  const requestId=captureRequest;
  captureRequest=null;
  resetPreview();
  try {
    const result=await chrome.runtime.sendMessage({type:'STOP_CAPTURE',requestId});
    if(!captureRequest)status.textContent=result?.ok?'Capture cancelled':'Capture could not be stopped.';
  } catch {
    if(!captureRequest)status.textContent='Capture could not be stopped.';
  } finally {if(!captureRequest)capturing(false);}
});

chrome.runtime.onMessage.addListener((message,sender) => {
  if(sender?.id!==chrome.runtime.id || message?.type!=='CAPTURE_PROGRESS'
    || !captureRequest || message.requestId!==captureRequest)return;
  const capture=message.capture;
  if(!Number.isFinite(capture?.progress) || !Number.isFinite(capture.maxProgress))return;
  progress.max=capture.maxProgress;
  progress.value=capture.progress;
  status.textContent=`Capture ${capture.progress} ${capture.mode==='pagination'?'pages':'rows'}`;
});

const caseSelector = document.querySelector('#case-selector');
const newCase = document.querySelector('#new-case');
const caseName = document.querySelector('#case-name');
const caseFlow = createCaseFlow({render:(record, blocks) => {
  chartView.setCase(record, blocks);
  autoResearch.setEvents(record.events,record.claims);
  research.setAvailable(record.analyses.length > 0);
}});
async function refreshCases() {
  caseSelector.replaceChildren();
  for (const record of await caseFlow.list()) {
    const option = document.createElement('option'); option.value = record.id; option.textContent = record.name;
    option.selected = record.id === caseFlow.activeId; caseSelector.append(option);
  }
}
async function manageCase(action) {
  if (research.isSaving()) return;
  research.reset();
  autoResearch.reset();
  research.setWorking(true);
  analyse.disabled = caseSelector.disabled = newCase.disabled = document.querySelector('#clear-case').disabled = true;
  try {
    await action(); await refreshCases();
    const demo=document.querySelector('#demo-button');
    if(demo){demo.dataset.open='no';demo.textContent='Try demo';}
    previewContent.replaceChildren(); preview.hidden = true;
  } catch(error) { status.textContent = `Case operation failed: ${error.message}`; }
  finally { research.setWorking(false); analyse.disabled = caseSelector.disabled = newCase.disabled = clearCaseButton.disabled = false; }
}
await refreshDestination();
await manageCase(() => caseFlow.init());
const demoButton=document.querySelector('#demo-button');
demoButton.addEventListener('click',async()=>{
  if(analyse.disabled)return;
  if(demoButton.dataset.open==='yes'){
    await manageCase(()=>caseFlow.select(caseFlow.activeId));
    return;
  }
  research.reset();
  autoResearch.reset();
  research.setAvailable(false);
  demoButton.dataset.open='yes';
  demoButton.textContent='Back to my case';
  resetPreview();
  await chartView.showDemo();
  status.textContent='Demo only. No provider request was made.';
});
newCase.addEventListener('click', () => manageCase(async () => {
  await caseFlow.newCase(caseName.value); caseName.value = ''; status.textContent = 'New empty case ready.';
}));
caseSelector.addEventListener('change', () => manageCase(async () => {
  await caseFlow.select(caseSelector.value); status.textContent = 'Stored case loaded.';
}));
document.querySelector('#clear-case').addEventListener('click', () => manageCase(async () => {
  analysisGeneration++; activeAnalysis?.abort(); cancelAnalysis.hidden = true; elapsed.hidden = true; captureRequest=null; capturing(false); resetPreview();
  bridgeView.clearContext();
  await chrome.runtime.sendMessage({type:'CANCEL_ANALYSIS'});
  await caseFlow.clear();
  status.textContent = 'Case cleared. Other cases and downloaded exports are not removed.';
}));

