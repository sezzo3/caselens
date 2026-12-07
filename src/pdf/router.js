/** Decide how the active tab will be extracted without performing any network request. */
export function routeExtraction({ url, contentType = '', embedUrl = '' }) {
  if (embedUrl) {
    try {
      const parent=new URL(url), source=new URL(embedUrl,parent);
      if(['http:','https:'].includes(source.protocol) && source.origin===parent.origin
        && !source.username && !source.password && source.href.length<=8192) return {kind:'pdf',url:source.href};
    } catch { /* unusable embed: leave the parent page as the source */ }
  }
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
    if(parsed.username || parsed.password || parsed.href.length>8192) return 'CaseLens cannot analyse a URL containing credentials or exceeding its length limit.';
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
  if (/Cannot access (?:a )?file|file:\/\/.*not allowed|Access to file|not allowed to load local resource/i.test(message)
    || (String(url).startsWith('file:') && /permission|access denied|^denied$/i.test(message))) {
    return 'Allow CaseLens access to file URLs in chrome://extensions, then try again.';
  }
  if (/Chrome Web Store|chromewebstore/i.test(message)) return 'Chrome does not allow extensions to analyse the Chrome Web Store.';
  if (/chrome:\/\/|Cannot access a chrome/i.test(message)) return 'CaseLens cannot analyse chrome:// or other browser-internal pages.';
  return message;
}
