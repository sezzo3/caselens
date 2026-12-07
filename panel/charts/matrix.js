import { emptyState, createTooltip, textElement, appendFindingEvidence } from './shared.js';

export function render(container, data, options = {}) {
  if (!data.rows.length || !data.columns.length) return emptyState(container, 'No claims to chart.');
  container.replaceChildren();
  const document = container.ownerDocument;
  const speakers = new Map(data.rows.map(({id, name}) => [id, name]));
  const subjects = new Map(data.columns.map(({id, name}) => [id, name]));
  const list = textElement(document, 'ul', 'finding-list', '');
  for (const claim of data.cells) {
    const item = textElement(document, 'li', 'finding-card', '');
    item.append(
      textElement(document, 'p', 'finding-meta', `Made by ${speakers.get(claim.rowId)} · About ${subjects.get(claim.columnId)} · ${claim.stance}`),
      textElement(document, 'p', 'finding-summary', claim.statement),
    );
    appendFindingEvidence(document, item, claim.evidence, options.sources);
    list.append(item);
  }
  const tooltip = createTooltip(container);
  const scroller = document.createElement('div');
  scroller.className = 'table-scroll stance-scroll';
  scroller.tabIndex = 0;
  scroller.setAttribute('role','region');
  scroller.setAttribute('aria-label','Scrollable stance matrix');
  const table = textElement(document, 'table', 'claim-matrix', '');
  table.setAttribute('aria-label', 'Claim stance matrix');
  const thead = document.createElement('thead');
  const header = document.createElement('tr');
  const corner = textElement(document, 'th', 'stance-corner', 'Speaker / subject');
  corner.setAttribute('scope','col');
  header.append(corner);
  for (const column of data.columns) {
    const cell=document.createElement('th');
    cell.className='stance-column';
    cell.setAttribute('scope','col');
    cell.title=column.name;
    cell.append(textElement(document,'span','matrix-column-label',column.name));
    header.append(cell);
  }
  thead.append(header);
  table.append(thead);
  const tbody = document.createElement('tbody');
  const lookup = new Map();
  for (const claim of data.cells) {
    const key=JSON.stringify([claim.rowId,claim.columnId]);
    const cellClaims=lookup.get(key)||[];
    cellClaims.push(claim);
    lookup.set(key,cellClaims);
  }
  for (const row of data.rows) {
    const tr = document.createElement('tr');
    const speaker=textElement(document,'th','stance-row-label',row.name);
    speaker.setAttribute('scope','row');
    speaker.title=row.name;
    tr.append(speaker);
    for (const column of data.columns) {
      const claims = lookup.get(JSON.stringify([row.id,column.id])) || [];
      const stances = [...new Set(claims.map((claim) => claim.stance))];
      const td = textElement(document, 'td', ['matrix-cell', ...stances.map((stance) => `stance-${stance}`)].join(' '), stances.length ? '' : '—');
      if (claims.length) {
        td.setAttribute('tabindex','0');
        td.setAttribute('aria-label', `${row.name} about ${column.name}: ${stances.join(', ')}`);
        for (const stance of stances) td.append(textElement(document,'span','stance-word',stance));
        const show = (event) => {
          tooltip.show(event, `${row.name} → ${column.name}`, claims.flatMap((claim) => claim.evidence),
            claims.map((claim) => `${claim.claimId}: ${claim.statement}`));
        };
        td.addEventListener('pointerenter', show);
        td.addEventListener('focus', show);
        td.addEventListener('click', show);
        td.addEventListener('pointerleave', tooltip.hide);
        td.addEventListener('focusout', tooltip.hide);
      }
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(tbody);
  scroller.append(table);
  const overview = textElement(document, 'details', 'claim-overview', '');
  overview.setAttribute('open','');
  overview.append(textElement(document, 'summary', '', 'Stance matrix'), scroller);
  container.insertBefore(overview, tooltipHost(container));
  container.insertBefore(list, tooltipHost(container));
  return () => tooltip.destroy();
}

function tooltipHost(container) {
  return container.querySelector('.chart-tooltip');
}
