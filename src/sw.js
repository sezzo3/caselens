import { CaptureSession } from './capture/session.js';

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

let captureSession = null;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('panel/'))) return false;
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
    })().catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === 'STOP_CAPTURE') {
    captureSession?.cancel().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
