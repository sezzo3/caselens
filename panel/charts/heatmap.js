import { emptyState, createTooltip, textElement } from './shared.js';

export function render(container, data, options = {}) {
  if (data.entities.length < 2) return emptyState(container);
  container.replaceChildren();
  const document = container.ownerDocument;
  const tooltip = createTooltip(container);
  const scroller = document.createElement('div');
  scroller.className = 'table-scroll';
  const table = textElement(document, 'table', 'heatmap-grid', '');
  table.setAttribute('aria-label', 'Entity co-mention heatmap');
  const head = document.createElement('thead');
  const header = document.createElement('tr');
  header.append(textElement(document, 'th', '', 'Entity'));
  for (const entity of data.entities) header.append(textElement(document, 'th', '', entity.name));
  head.append(header);
  table.append(head);
  const body = document.createElement('tbody');
  const maximum = Math.max(1, ...data.cells.map((cell) => cell.count));
  for (const source of data.entities) {
    const row = document.createElement('tr');
    row.append(textElement(document, 'th', '', source.name));
    for (const target of data.entities) {
      const pair = data.cells.find((cell) => (cell.source === source.id && cell.target === target.id)
        || (cell.source === target.id && cell.target === source.id));
      const count = source.id === target.id ? 0 : pair?.count || 0;
      const intensity = count ? Math.max(1, Math.ceil(count / maximum * 4)) : 0;
      const cell = textElement(document, 'td', `heat-cell heat-${intensity}`, source.id === target.id ? '—' : String(count));
      cell.dataset.pair = `${source.id}:${target.id}`;
      cell.setAttribute('tabindex', '0');
      if (pair && source.id !== target.id) {
        const show = (event) => tooltip.show(event, `${source.name} + ${target.name}: ${count} shared block${count === 1 ? '' : 's'}`, pair.evidence,
          pair.blockIds.map((id) => `Shared extraction block: ${id}`));
        cell.addEventListener('pointerenter', show);
        cell.addEventListener('focus', show);
        cell.addEventListener('pointerleave', tooltip.hide);
        cell.addEventListener('focusout', tooltip.hide);
      }
      row.append(cell);
    }
    body.append(row);
  }
  table.append(body);
  scroller.append(table);
  container.insertBefore(scroller, container.querySelector('.chart-tooltip'));
  return () => tooltip.destroy();
}
