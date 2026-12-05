/** Decide how the active tab will be extracted without performing any network request. */
export function routeExtraction({ url, contentType = '', embedUrl = '' }) {
  if (embedUrl) return { kind: 'pdf', url: new URL(embedUrl, url).href };
  const mime = String(contentType).split(';', 1)[0].trim().toLowerCase();
  let pathname = '';
  try { pathname = new URL(url).pathname.toLowerCase(); } catch { pathname = String(url).split(/[?#]/, 1)[0].toLowerCase(); }
  if (mime === 'application/pdf' || mime === 'application/x-pdf' || pathname.endsWith('.pdf')) {
    return { kind: 'pdf', url };
  }
  return { kind: 'html', url };
}

export function tabUrlError(url) {
  if (!url) return 'No active tab URL is available.';
  if (/^(?:chrome|edge|about|devtools|chrome-extension):/i.test(url)) {
    return 'CaseLens cannot analyse chrome:// or other browser-internal pages.';
  }
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'chromewebstore.google.com'
      || (parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore'))) {
      return 'Chrome does not allow extensions to analyse the Chrome Web Store.';
    }
  } catch {
    return 'The active tab has an invalid URL.';
  }
  if (!/^(?:https?|file):/i.test(url)) return 'CaseLens can analyse only HTTP(S) pages and accessible file URLs.';
  return null;
}

export function friendlyAnalysisError(error, url = '') {
  const message = String(error?.message || error || 'unknown error');
  if (String(url).startsWith('file:') || /Cannot access (?:a )?file|file:\/\/.*not allowed|Access to file/i.test(message)) {
    return 'Allow CaseLens access to file URLs in chrome://extensions, then try again.';
  }
  if (/Chrome Web Store|chromewebstore/i.test(message)) return 'Chrome does not allow extensions to analyse the Chrome Web Store.';
  if (/chrome:\/\/|Cannot access a chrome/i.test(message)) return 'CaseLens cannot analyse chrome:// or other browser-internal pages.';
  return message;
}
