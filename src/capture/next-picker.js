const forbiddenPattern = /(?:^|[\s_:-])(?:cookie|consent|login|log-in|signin|sign-in|subscribe|subscription|accept)(?:$|[\s_:-])/i;

export function forbidden(element) {
  const text = typeof element === 'string' ? element : [
    element.id, element.getAttribute('class'), element.getAttribute('aria-label'),
    element.getAttribute('title'), element.textContent,
  ].filter(Boolean).join(' ');
  return forbiddenPattern.test(text);
}

function disabled(element) {
  return Boolean(element.disabled || element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true');
}

/** Resolve only rel=next automatically; all other controls require an explicit picker selection. */
export function resolveNextControl(document, options = {}) {
  const automatic = Array.from(document.querySelectorAll('a[rel]'))
    .find((anchor) => anchor.getAttribute('rel').toLowerCase().split(/\s+/).includes('next'));
  const control = options.picked || automatic || null;
  if (!control) return null;
  const href = control.localName === 'a' && control.getAttribute('href')
    ? new URL(control.getAttribute('href'), options.url || document.location?.href).href
    : null;
  const base = new URL(options.url || document.location?.href);
  return {
    control,
    kind: control.localName === 'a' && href ? 'anchor' : 'button',
    href,
    sameOrigin: href ? new URL(href).origin === base.origin : true,
    disabled: disabled(control),
    forbidden: forbidden(control),
    userPicked: Boolean(options.picked),
  };
}

export default resolveNextControl;
