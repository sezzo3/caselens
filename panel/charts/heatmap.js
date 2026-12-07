import { emptyState, createTooltip, textElement } from './shared.js';

export function render(container, data, options = {}) {
  if (data.entities.length < 2) return emptyState(container);
  container.replaceChildren();
  const document = container.ownerDocument;
  const tooltip = createTooltip(container);
  const scroller = document.createElement('div');
  scroller.className = 'table-scroll heatmap-scroll';
  scroller.setAttribute('tabindex', '0');
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', 'Scrollable entity co-mention heatmap');
  const table = textElement(document, 'table', 'heatmap-grid', '');
  table.setAttribute('aria-label', 'Entity co-mention heatmap');
  const head = document.createElement('thead');
  const header = document.createElement('tr');
  const corner = textElement(document, 'th', 'heatmap-corner', 'Entity');
  corner.setAttribute('scope', 'col');
  header.append(corner);
  for (const entity of data.entities) {
    const column = document.createElement('th');
    column.setAttribute('scope', 'col');
    column.className = 'heatmap-column';
    column.title = entity.name;
    column.append(textElement(document, 'span', 'heatmap-column-label matrix-column-label', entity.name));
    header.append(column);
  }
  head.append(header);
  table.append(head);
  const body = document.createElement('tbody');
  const cells = new Map();
  let maximum = 1;
  for (const pair of data.cells) {
    cells.set(JSON.stringify([pair.source, pair.target]), pair);
    cells.set(JSON.stringify([pair.target, pair.source]), pair);
    maximum = Math.max(maximum, pair.count);
  }
  for (const source of data.entities) {
    const row = document.createElement('tr');
    const label = textElement(document, 'th', 'heatmap-row-label', source.name);
    label.setAttribute('scope', 'row');
    label.title = source.name;
    row.append(label);
    for (const target of data.entities) {
      const pair = cells.get(JSON.stringify([source.id, target.id]));
      const count = source.id === target.id ? 0 : pair?.count || 0;
      const intensity = count ? Math.max(1, Math.ceil(count / maximum * 4)) : 0;
      const cell = textElement(document, 'td', `heat-cell heat-${intensity}`, source.id === target.id ? '—' : String(count));
      cell.dataset.pair = `${source.id}:${target.id}`;
      if (pair && count) {
        cell.setAttribute('tabindex', '0');
        cell.setAttribute('aria-label', `${source.name} and ${target.name}: ${count} shared passage${count === 1 ? '' : 's'}`);
        const show = (event) => tooltip.show(event, `${source.name} + ${target.name}: ${count} shared passage${count === 1 ? '' : 's'}`, pair.evidence);
        cell.addEventListener('pointerenter', show);
        cell.addEventListener('focus', show);
        cell.addEventListener('click', show);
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
