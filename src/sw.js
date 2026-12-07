import { validateExtraction } from './extract/contract.js';
import { ensureStorageRoom } from './store.js';
import { discoverModels } from './provider-models.js';
import { AnalysisGate } from './confirmation-session.js';
import { BridgeClient } from '../panel/bridge.js';
import { CaptureSession } from './capture/session.js';
import { withStructuredEvidence } from './prompts.js';
import { routeExtraction, tabUrlError, friendlyAnalysisError } from './pdf/router.js';

// Let Chrome dispatch the real action click so it grants activeTab first.
function useExplicitAction() {
  return chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
}
chrome.runtime.onInstalled.addListener(useExplicitAction);
chrome.runtime.onStartup?.addListener(useExplicitAction);
chrome.action.onClicked.addListener((tab) => {
  if (Number.isInteger(tab?.id)) return chrome.sidePanel.open({ tabId: tab.id });
});

const analysisGate = new AnalysisGate();
let tunnelPort = null;
let tunnelSettings = null;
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
    if (!tab.url) throw new Error('CaseLens cannot read this tab yet. Click the CaseLens toolbar icon on the page you want to analyse, then try again.');
    const restricted = tabUrlError(tab.url);
    if (restricted) throw new Error(restricted);
    let route = routeExtraction({ url: tab.url });
    if (route.kind === 'html') {
      const embedUrl = await findPdfEmbed(tab.id);
      route = routeExtraction({ url: tab.url, embedUrl });
    }
    if (route.kind !== 'pdf') return await extractHtml(tab.id);
    const pdf = await extractDirectPdf(route.url);
    if (!pdf.text) {
      const noText = pdf.extraction?.warnings?.includes('no-text-layer-ocr-not-supported');
      throw new Error(noText
        ? (pdf.truncated ? 'No readable PDF text was found in the pages checked. Some pages were not read. CaseLens does not perform OCR.' : 'This PDF has no readable text layer. CaseLens does not perform OCR.')
        : 'The PDF could not be captured within the extraction limits.');
    }
    return pdf;
  } catch (error) {
    throw new Error(friendlyAnalysisError(error, tab?.url || ''));
  }
}

async function prepareAnalysis(toolContext, retryFor) {
  await ensureStorageRoom(chrome.storage.local);
  if (toolContext !== undefined && (typeof toolContext !== 'string' || toolContext.length > 262144)) throw new Error('Invalid tool context');
  const [before] = await chrome.tabs.query({active:true,currentWindow:true});
  if (retryFor && (before?.id !== retryFor.tabId || before?.url !== retryFor.url)) {
    throw new Error('Return to the original page before trying a focused retry.');
  }
  const captured = await extractActiveTab();
  if(!validateExtraction(captured))throw new Error('The page could not be represented within CaseLens’s extraction limits. No page data was sent.');
  const extraction = withStructuredEvidence(captured);
  const [after] = await chrome.tabs.query({active:true,currentWindow:true});
  if (before?.id !== after?.id || before?.windowId !== after?.windowId || before?.url !== after?.url) throw new Error('Active page changed during extraction; try again.');
  const settings = await analysisSettings();
  if (['llmgate','openai','anthropic','openrouter'].includes(settings.provider || 'llmgate') && !settings.apiKey) throw new Error('Set your LLM key in options');
  extraction.originTag = {tabId:after.id,url:after.url,origin:new URL(after.url).origin};
  return analysisGate.prepare(extraction,settings,after,toolContext,Boolean(retryFor));
}

// The worker owns extraction and the single-use approval but hands the approved
// job back immediately. Chrome can terminate a worker whose fetch has waited
// more than 30 seconds for response headers; the visible panel has no such cap.
async function claimAnalysis(message) {
  const settings = await analysisSettings();
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  const {extraction,toolContext,focused} = analysisGate.consume(message.id,message,settings,tab);
  if (toolContext !== undefined && (typeof toolContext !== 'string' || toolContext.length > 262144)) throw new Error('Invalid tool context');
  if (settings.provider === 'ssh' && (!tunnelPort || bridge.status !== 'connected'
      || tunnelSettings !== JSON.stringify(settings.ssh))) throw new Error('Open the configured SSH tunnel first.');
  const {provider = 'llmgate', model, apiKey, baseUrl} = settings;
  return {extraction, toolContext, focused, settings:{provider, model, apiKey, baseUrl, tunnelPort}};
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message?.type === 'OPTIONS_DISCOVER_SSH_MODELS' && sender.url === chrome.runtime.getURL('src/options.html')) {
    (async () => {
      const { provider, ssh } = await chrome.storage.local.get(['provider', 'ssh']);
      if (provider !== 'ssh' || !tunnelPort || bridge.status !== 'connected' || tunnelSettings !== JSON.stringify(ssh)) {
        throw new Error('Open the configured SSH tunnel in the CaseLens side panel first.');
      }
      return discoverModels('ssh', { tunnelPort });
    })().then(models => sendResponse({ ok: true, models }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (sender.tab || sender.url !== chrome.runtime.getURL('panel/index.html')) return false;
  if (message?.type === 'RESEARCH_MODEL_SETTINGS') {
    (async()=>{
      const settings=await analysisSettings();
      if (settings.provider==='ssh' && (!tunnelPort || bridge.status!=='connected' || tunnelSettings!==JSON.stringify(settings.ssh))) {
        throw new Error('Open your configured SSH tunnel first.');
      }
      return settings;
    })().then(result=>sendResponse({ok:true,result})).catch(error=>sendResponse({ok:false,error:error.message}));
    return true;
  }
  if (message?.type === 'BRIDGE_CONNECT' || message?.type === 'BRIDGE_RPC') {
    (async () => {
      if (message.type === 'BRIDGE_CONNECT') return connectBridge();
      if (bridge.status !== 'connected' || !BRIDGE_METHODS.has(message.method)) throw new Error('Bridge request unavailable');
      const ssh = message.method === 'tunnel/open' ? (await chrome.storage.local.get('ssh')).ssh : null;
      const result = await bridge.request(message.method, message.params);
      if (message.method === 'tunnel/open' && result.status === 'up') {
        tunnelPort = result.port;
        tunnelSettings = JSON.stringify(ssh);
      }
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
  if (message?.type === 'PREPARE_ANALYSIS' || message?.type === 'CLAIM_ANALYSIS') {
    (message.type === 'PREPARE_ANALYSIS' ? prepareAnalysis(message.toolContext, message.retryFor) : claimAnalysis(message)).then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message, code: error.code, rawOutput: error.rawOutput, extraction: error.extraction }));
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
      if (captureSession) throw new Error('A capture is already in progress.');
      captureSession = new CaptureSession(chrome, {
        tabId: tab.id, url: tab.url, mode: message.mode, pickedSelector: message.pickedSelector || null,
        onProgress: (capture) => chrome.runtime.sendMessage({ type:'CAPTURE_PROGRESS', capture, requestId:message.requestId }).catch(() => {}),
      });
      try { sendResponse({ ok: true, result: await captureSession.start() }); }
      finally { captureSession = null; }
    })().catch((error) => sendResponse({ ok: false, error: error.message, rawOutput: error.rawOutput, extraction: error.extraction }));
    return true;
  }
  if (message?.type === 'STOP_CAPTURE') {
    Promise.resolve(captureSession?.cancel()).then(() => sendResponse({ ok: true }),
      () => sendResponse({ ok: false, error: 'Could not stop capture' }));
    return true;
  }
  return false;
});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && ['provider','apiKey','model','baseUrl','ssh'].some(key => Object.hasOwn(changes,key))) {
    analysisGate.clear();
  }
});

