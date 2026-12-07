import '../../vendor/d3/d3.v7.min.js';

export const d3 = globalThis.d3;

export function size(container, options, fallbackHeight = 320) {
  return {
    width: Math.max(280, Math.round(options.width || container.clientWidth || 400)),
    height: Math.max(180, Math.round(options.height || fallbackHeight)),
  };
}

export function textElement(document, tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

export function appendFindingEvidence(document, item, evidence, sources) {
  for (const anchor of evidence) {
    item.append(textElement(document, 'blockquote', 'finding-evidence', anchor.quote));
    const source = sources?.get(anchor.block_id);
    if (!source) continue;
    const parts = [source.pageNumber ? `PDF page ${source.pageNumber}` : '', source.evidenceRow, source.evidenceColumn].filter(Boolean);
    let url;
    try { url = new URL(source.sourceUrl); } catch {}
    const ref = textElement(document, 'p', 'finding-meta finding-source', parts.join(' · '));
    if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
      const link = textElement(document, 'a', '', 'Open source');
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      ref.append(parts.length ? ' · ' : '', link);
    }
    if (ref.textContent) item.append(ref);
  }
}

export function emptyState(container, message = 'Not enough structured data on this page to chart.') {
  container.replaceChildren(textElement(container.ownerDocument, 'p', 'empty-state', message));
  return () => {};
}

export function createTooltip(container) {
  const document = container.ownerDocument;
  const tooltip = textElement(document, 'div', 'chart-tooltip', '');
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  container.append(tooltip);
  return {
    show(event, title, evidence = [], details = []) {
      tooltip.replaceChildren(textElement(document, 'strong', 'tooltip-title', title));
      for (const detail of details) tooltip.append(textElement(document, 'span', 'tooltip-detail', detail));
      const anchors = evidence.length ? evidence : [{ quote: 'No evidence quote available.' }];
      for (const anchor of anchors) {
        const quote = textElement(document, 'blockquote', 'tooltip-evidence', `“${anchor.quote}”`);
        tooltip.append(quote);
        if (anchor.text && anchor.text !== anchor.quote) {
          tooltip.append(textElement(document, 'span', 'tooltip-block-text', anchor.text));
        }
      }
      tooltip.style.maxHeight = container.clientHeight > 0
        ? `${Math.max(0, Math.min(280, container.clientHeight - 8))}px` : '';
      tooltip.hidden = false;
      const bounds = container.getBoundingClientRect?.() || { left: 0, top: 0 };
      const x = Number.isFinite(event?.clientX) ? event.clientX - bounds.left + 10 : 8;
      const y = Number.isFinite(event?.clientY) ? event.clientY - bounds.top + 10 : 8;
      const maxLeft = container.clientWidth > 0 ? Math.max(0, container.clientWidth - tooltip.offsetWidth - 4) : Infinity;
      tooltip.style.left = `${Math.min(maxLeft, Math.max(0, x))}px`;
      const maxTop = container.clientHeight > 0 ? Math.max(0, container.clientHeight - tooltip.offsetHeight - 4) : Infinity;
      tooltip.style.top = `${Math.min(maxTop, Math.max(0, y))}px`;
    },
    hide() { tooltip.hidden = true; },
    destroy() { tooltip.remove(); },
  };
}

export function evidenceHandlers(selection, tooltip, title, evidence, details = () => []) {
  return selection
    .on('pointerenter', function onEnter(event, datum) {
      tooltip.show(event, title(datum), evidence(datum), details(datum));
    })
    .on('pointermove', function onMove(event, datum) {
      tooltip.show(event, title(datum), evidence(datum), details(datum));
    })
    .on('pointerleave focusout', tooltip.hide)
    .on('focus', function onFocus(event, datum) {
      tooltip.show(event, title(datum), evidence(datum), details(datum));
    });
}
