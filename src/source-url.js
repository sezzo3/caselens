// Outbound provenance is conservative: a query parameter without a known
// public shape may be a credential even when its name looks innocuous.
const PUBLIC_NUMERIC = /^(?:id|p|page|article_?id|story_?id|document_?id|year|month|day)$/i;
const TRACKING = /^(?:utm_[a-z0-9_]+|gclid|fbclid|msclkid)$/i;

export function safeEvidenceUrl(value) {
  if (typeof value !== 'string' || !value || /[\u0000-\u001f\u007f]/.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  const keep = new URLSearchParams();
  let removedTracking = false;
  for (const [key, item] of url.searchParams) {
    if (TRACKING.test(key)) { removedTracking = true; continue; }
    if (!(PUBLIC_NUMERIC.test(key) && /^[0-9]{1,12}$/.test(item))
      && !(/^lang$/i.test(key) && /^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(item))) return null;
    keep.append(key,item);
  }
  if (removedTracking) url.search = keep.toString();
  if (url.hash && !/^#page=[0-9]{1,6}$/i.test(url.hash)) url.hash = '';
  return url.href;
}
