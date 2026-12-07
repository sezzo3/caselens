import { emptyState, textElement } from './shared.js';

export function render(container, data, options = {}) {
  if (data.entities.length < 2) return emptyState(container);
  container.replaceChildren();
  const document = container.ownerDocument;
  const hint = textElement(document, 'p', 'heatmap-hint', 'Select a highlighted count to read the shared passages.');
  const reader = document.createElement('dialog');
  reader.className = 'heatmap-reader';
  reader.setAttribute('aria-labelledby', 'heatmap-reader-title');
  const headerBar = textElement(document, 'div', 'heatmap-reader-header', '');
  const title = textElement(document, 'h3', '', '');
  title.id = 'heatmap-reader-title';
  const close = textElement(document, 'button', 'heatmap-reader-close', 'Close');
  close.type = 'button';
  close.setAttribute('autofocus', '');
  close.addEventListener('click', () => reader.close());
  headerBar.append(title, close);
  const passages = textElement(document, 'div', 'heatmap-reader-passages', '');
  passages.setAttribute('role', 'region');
  passages.setAttribute('aria-label', 'Shared passages');
  passages.tabIndex = 0;
  reader.append(headerBar, passages);

  function openEvidence(heading, evidence) {
    title.textContent = heading;
    passages.replaceChildren();
    if (!evidence?.length) {
      passages.append(textElement(document, 'p', '', 'No evidence quote available.'));
    }
    for (const anchor of evidence || []) {
      const quote = anchor.quote || '';
      const context = anchor.text || '';
      const start = quote ? context.indexOf(quote) : -1;
      const passage = textElement(document, 'blockquote', 'heatmap-passage', '');
      if (start >= 0) {
        passage.append(context.slice(0, start), textElement(document, 'mark', '', quote), context.slice(start + quote.length));
      } else {
        passage.append(textElement(document, 'mark', '', quote));
        if (context) passage.append(textElement(document, 'p', '', context));
      }
      passages.append(passage);
    }
    if (!reader.open) reader.showModal();
    passages.scrollTop = 0;
  }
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
      const cell = textElement(document, 'td', `heat-cell heat-${intensity}`, count ? '' : source.id === target.id ? '—' : '0');
      cell.dataset.pair = `${source.id}:${target.id}`;
      if (pair && count) {
        const label = `${count} shared passage${count === 1 ? '' : 's'}`;
        const button = textElement(document, 'button', 'heatmap-trigger', String(count));
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-label', `${source.name} and ${target.name}: ${label}`);
        button.addEventListener('click', () => openEvidence(`${source.name} + ${target.name}: ${label}`, pair.evidence));
        cell.append(button);
      }
      row.append(cell);
    }
    body.append(row);
  }
  table.append(body);
  scroller.append(table);
  container.append(hint, scroller, reader);
  return () => {
    if (reader.open) reader.close();
    reader.remove();
  };
}
