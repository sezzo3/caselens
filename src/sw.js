import { AnalysisGate } from './confirmation-session.js';
import { BridgeClient } from '../panel/bridge.js';
import { CaptureSession } from './capture/session.js';
import { analyse, buildPageFacts } from './llm.js';
import { routeExtraction, tabUrlError, friendlyAnalysisError } from './pdf/router.js';

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

const analysisGate = new AnalysisGate();
let tunnelPort = null;
const analysisSettings = async () => ({...await chrome.storage.local.get(['provider','apiKey','model','baseUrl','ssh']),tunnelPort});
const bridge = new BridgeClient({ onStatus(status) {
  if (status !== 'connected') tunnelPort = null;
  chrome.runtime.sendMessage({ type: 'BRIDGE_STATUS', status }).catch(() => {});
} });
async function connectBridge() {
  const settings = await chrome.storage.local.get(['provider', 'bridge']);
  if (!settings.bridge?.enabled && settings.provider !== 'ssh') {
    bridge.disconnect(); throw new Error('Enable bridge in options');
  }
  await bridge.connect(settings.bridge || {});
  return { status: bridge.status };
}
const BRIDGE_METHODS = new Set(['tools/list', 'tools/call', 'tunnel/open', 'tunnel/status', 'tunnel/close']);
let captureSession = null;
let offscreenPromise = null;
const offscreenUrl = chrome.runtime.getURL('src/pdf/offscreen.html');

async function offscreenExists() {
  if (chrome.offscreen.hasDocument) return chrome.offscreen.hasDocument();
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [offscreenUrl] });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreen() {
  if (offscreenPromise) return offscreenPromise;
  offscreenPromise = (async () => {
    if (await offscreenExists()) return;
    await chrome.offscreen.createDocument({
      url: 'src/pdf/offscreen.html',
      reasons: ['DOM_PARSER'],
      justification: 'Extract text from a user-requested PDF with the packaged PDF.js worker.',
    });
  })();
  try { await offscreenPromise; } finally { offscreenPromise = null; }
}

async function extractDirectPdf(url) {
  await ensureOffscreen();
  const response = await chrome.runtime.sendMessage({ target: 'pdf-offscreen', type: 'EXTRACT_PDF', url });
  if (!response?.ok) throw new Error(response?.error || 'PDF extraction did not return a result');
  return response.result;
}

async function findPdfEmbed(tabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const element = document.querySelector('embed[type="application/pdf" i], object[type="application/pdf" i]');
      if (!element) return null;
      const source = element.getAttribute('src') || element.getAttribute('data');
      return source ? new URL(source, location.href).href : null;
    },
  });
  return results[0]?.result || null;
}

async function extractHtml(tabId) {
  const results = await chrome.scripting.executeScript({ target: { tabId }, files: ['src/extract.iife.js'] });
  const result = results[0]?.result;
  if (!result) throw new Error('The page did not return an extraction result.');
  if (!result.text && !(result.tables || []).length && !(result.recordSets || []).length) {
    throw new Error('No readable text, tables, or records were found on this page.');
  }
  return result;
}

async function extractActiveTab() {
  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab is available.');
    const restricted = tabUrlError(tab.url || '');
    if (restricted) throw new Error(restricted);
    let route = routeExtraction({ url: tab.url });
    if (route.kind === 'html') {
      const embedUrl = await findPdfEmbed(tab.id);
      route = routeExtraction({ url: tab.url, embedUrl });
    }
    return route.kind === 'pdf' ? await extractDirectPdf(route.url) : await extractHtml(tab.id);
  } catch (error) {
    throw new Error(friendlyAnalysisError(error, tab?.url || ''));
  }
}

async function prepareAnalysis(toolContext) {
  if (toolContext !== undefined && (typeof toolContext !== 'string' || toolContext.length > 262144)) throw new Error('Invalid tool context');
  const [before] = await chrome.tabs.query({active:true,currentWindow:true});
  const extraction = await extractActiveTab();
  const [after] = await chrome.tabs.query({active:true,currentWindow:true});
  if (before?.id !== after?.id || before?.windowId !== after?.windowId || before?.url !== after?.url) throw new Error('Active page changed during extraction; try again.');
  const settings = await analysisSettings();
  if (['llmgate','openai','anthropic','openrouter'].includes(settings.provider || 'llmgate') && !settings.apiKey) throw new Error('Set your LLM key in options');
  extraction.originTag = {tabId:after.id,url:after.url,origin:new URL(after.url).origin};
  return analysisGate.prepare(extraction,settings,after,toolContext);
}

async function analyseActiveTab(message) {
  const settings = await analysisSettings();
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  const {extraction,toolContext} = analysisGate.consume(message.id,message,settings,tab);
  if (toolContext !== undefined && (typeof toolContext !== 'string' || toolContext.length > 262144)) throw new Error('Invalid tool context');
  if (settings.provider === 'ssh' && (!tunnelPort || bridge.status !== 'connected')) throw new Error('SSH tunnel not connected — is the bridge running?');
  let modelAnalysis;
  try { modelAnalysis = await analyse(extraction.text, { ...extraction, toolContext }, {
    ...settings, tunnelPort, provider: settings.provider || 'llmgate',
  }); } catch (error) { error.extraction = extraction; throw error; }
  // Model assertions can never supply page_facts; only extractor metadata is used.
  return { extraction, analysis: { ...modelAnalysis, page_facts: buildPageFacts(extraction) } };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || sender.tab || sender.url !== chrome.runtime.getURL('panel/index.html')) return false;
  if (message?.type === 'BRIDGE_CONNECT' || message?.type === 'BRIDGE_RPC') {
    (async () => {
      if (message.type === 'BRIDGE_CONNECT') return connectBridge();
      if (bridge.status !== 'connected' || !BRIDGE_METHODS.has(message.method)) throw new Error('Bridge request unavailable');
      const result = await bridge.request(message.method, message.params);
      if (message.method === 'tunnel/open' && result.status === 'up') tunnelPort = result.port;
      if (message.method === 'tunnel/close' || (message.method === 'tunnel/status' && result.status !== 'up')) tunnelPort = null;
      return result;
    })().then(result => sendResponse({ ok: true, result }))
      .catch(() => sendResponse({ ok: false, error: 'Bridge operation failed; check pairing and configuration' }));
    return true;
  }
  if (message?.type === 'CANCEL_ANALYSIS') {
    analysisGate.clear();
    (async () => { await captureSession?.cancel(); await chrome.storage.local.set({caselensCapture:null}); })()
      .then(() => sendResponse({ok:true})).catch(() => sendResponse({ok:false,error:'Could not clear capture'}));
    return true;
  }
  if (message?.type === 'PREPARE_ANALYSIS' || message?.type === 'ANALYSE_ACTIVE_TAB') {
    (message.type === 'PREPARE_ANALYSIS' ? prepareAnalysis(message.toolContext) : analyseActiveTab(message)).then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message, rawOutput: error.rawOutput, extraction: error.extraction }));
    return true;
  }
  if (message?.type === 'START_CAPTURE') {
    if (!['pagination', 'infinite-scroll'].includes(message.mode)) {
      sendResponse({ ok: false, error: 'Invalid capture mode' });
      return false;
    }
    (async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !/^https?:/.test(tab.url || '')) throw new Error('Capture requires an active HTTP(S) tab');
      captureSession = new CaptureSession(chrome, {
        tabId: tab.id, url: tab.url, mode: message.mode, pickedSelector: message.pickedSelector || null,
        onProgress: (capture) => chrome.runtime.sendMessage({ type: 'CAPTURE_PROGRESS', capture }).catch(() => {}),
      });
      const result = await captureSession.start();
      sendResponse({ ok: true, result });
    })().catch((error) => sendResponse({ ok: false, error: error.message, rawOutput: error.rawOutput, extraction: error.extraction }));
    return true;
  }
  if (message?.type === 'STOP_CAPTURE') {
    captureSession?.cancel().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && ['provider','apiKey','model','baseUrl','ssh'].some(key => Object.hasOwn(changes,key))) {
    analysisGate.clear(); analysisGate.session = {seenProviders:[],rememberedProviders:[]};
  }
});

