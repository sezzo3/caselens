import { emptyState, createTooltip, textElement } from './shared.js';

export function render(container, data, options = {}) {
  if (!data.rows.length || !data.columns.length) return emptyState(container, 'No claims to chart.');
  container.replaceChildren();
  const document = container.ownerDocument;
  const tooltip = createTooltip(container);
  const scroller = document.createElement('div');
  scroller.className = 'table-scroll';
  const table = textElement(document, 'table', 'claim-matrix', '');
  table.setAttribute('aria-label', 'Claim stance matrix');
  const thead = document.createElement('thead');
  const header = document.createElement('tr');
  header.append(textElement(document, 'th', '', 'Made by \ About'));
  for (const column of data.columns) header.append(textElement(document, 'th', '', column.name));
  thead.append(header);
  table.append(thead);
  const tbody = document.createElement('tbody');
  for (const row of data.rows) {
    const tr = document.createElement('tr');
    tr.append(textElement(document, 'th', '', row.name));
    for (const column of data.columns) {
      const claims = data.cells.filter((cell) => cell.rowId === row.id && cell.columnId === column.id);
      const stances = [...new Set(claims.map((claim) => claim.stance))];
      const td = textElement(document, 'td', ['matrix-cell', ...stances.map((stance) => `stance-${stance}`)].join(' '), stances.join(', ') || '—');
      td.setAttribute('tabindex', '0');
      if (claims.length) {
        const show = (event) => {
          tooltip.show(event, `${row.name} → ${column.name}`, claims.flatMap((claim) => claim.evidence),
            claims.map((claim) => `${claim.claimId}: ${claim.statement}`));
        };
        td.addEventListener('pointerenter', show);
        td.addEventListener('focus', show);
        td.addEventListener('pointerleave', tooltip.hide);
        td.addEventListener('focusout', tooltip.hide);
      }
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(tbody);
  scroller.append(table);
  container.insertBefore(scroller, tooltipHost(container));
  return () => tooltip.destroy();
}

function tooltipHost(container) {
  return container.querySelector('.chart-tooltip');
}
