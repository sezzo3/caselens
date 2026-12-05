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
      const anchors = evidence.length ? evidence : [{ quote: 'No evidence anchor available.', block_id: '' }];
      for (const anchor of anchors) {
        const quote = textElement(document, 'blockquote', 'tooltip-evidence', `“${anchor.quote}”`);
        if (anchor.block_id) quote.append(textElement(document, 'small', 'evidence-anchor', `Block ${anchor.block_id}`));
        tooltip.append(quote);
        if (anchor.text && anchor.text !== anchor.quote) {
          tooltip.append(textElement(document, 'span', 'tooltip-block-text', anchor.text));
        }
      }
      tooltip.hidden = false;
      const bounds = container.getBoundingClientRect?.() || { left: 0, top: 0 };
      const x = Number.isFinite(event?.clientX) ? event.clientX - bounds.left + 10 : 8;
      const y = Number.isFinite(event?.clientY) ? event.clientY - bounds.top + 10 : 8;
      tooltip.style.left = `${Math.max(0, x)}px`;
      tooltip.style.top = `${Math.max(0, y)}px`;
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
