import { isVisible, normalizeText, visibleText } from './quality.js';

const MAX_TABLES = 50;
const MAX_COLUMNS = 100;
const MAX_ROWS = 500;
const DEFAULT_TEXT_BUDGET = 60_000;
const layoutPattern = /(?:^|[\s_-])(?:layout|presentation|nested-menu|menu|navigation)(?:$|[\s_-])/i;

function crop(text,limit) {
  const end=text.length>limit && /[\uD800-\uDBFF]/.test(text[limit-1])?limit-1:limit;
  return text.slice(0,end);
}

function positiveInteger(value, fallback = 1) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function tableRows(table, styleOf) {
  return Array.from(table.querySelectorAll('tr')).filter((row) => (
    row.closest('table') === table && isVisible(row, styleOf)
  ));
}

function expandRows(rows, styleOf) {
  const active = new Map();
  const grid = [];
  let sawColumnOverflow = false;

  for (const row of rows) {
    const output = [];
    for (const [column, span] of active) {
      output[column] = span.value;
      span.remaining -= 1;
      if (span.remaining <= 0) active.delete(column);
    }

    const cells = Array.from(row.children).filter((cell) => /^(?:td|th)$/.test(cell.localName));
    let column = 0;
    for (const cell of cells) {
      while (output[column] !== undefined) column += 1;
      if (column >= MAX_COLUMNS) {
        sawColumnOverflow = true;
        break;
      }
      const colSpan = positiveInteger(cell.getAttribute('colspan'));
      const rowSpan = positiveInteger(cell.getAttribute('rowspan'));
      const value = visibleText(cell, styleOf);
      const width = Math.min(colSpan, MAX_COLUMNS - column);
      if (width < colSpan) sawColumnOverflow = true;
      for (let offset = 0; offset < width; offset += 1) {
        output[column + offset] = value;
        if (rowSpan > 1) active.set(column + offset, { value, remaining: rowSpan - 1 });
      }
      column += width;
    }
    if (cells.length) grid.push({ element: row, cells: output });
  }
  return { grid, sawColumnOverflow };
}

function uniqueHeaders(header, columnCount) {
  const used = new Set();
  return Array.from({length:columnCount},(_,index)=>{
    let base=crop(normalizeText(header[index]),184) || `column_${index+1}`;
    if(['__proto__','prototype','constructor','image','src','srcset','logo','video','audio'].includes(base.toLowerCase()))base=`column_${index+1}`;
    let label=base;
    for(let suffix=2;used.has(label.toLowerCase());suffix++)label=`${base}_${suffix}`;
    used.add(label.toLowerCase());
    return label;
  });
}

function cssEscape(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character.codePointAt(0).toString(16)} `);
}

function elementPath(element) {
  if (element.id) return `#${cssEscape(element.id)}`;
  const parts = [];
  for (let current = element; current?.nodeType === 1 && current.localName !== 'body'; current = current.parentElement) {
    const siblings = current.parentElement
      ? Array.from(current.parentElement.children).filter((sibling) => sibling.localName === current.localName)
      : [];
    const suffix = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(current) + 1})` : '';
    parts.unshift(`${current.localName}${suffix}`);
    if (current.id) {
      parts[0] = `#${cssEscape(current.id)}`;
      break;
    }
  }
  return parts.join(' > ');
}

function directCaption(table) {
  return Array.from(table.children).find((child) => child.localName === 'caption');
}

function isLayoutTable(table) {
  const semantics = [table.id, table.getAttribute('class'), table.getAttribute('role')].filter(Boolean).join(' ');
  if (table.getAttribute('role') === 'presentation' || layoutPattern.test(semantics)) return true;
  if (table.closest('nav')) return true;
  const menu = Array.from(table.querySelectorAll('ul, ol, menu')).find((list) => list.closest('table') === table);
  return Boolean(menu?.querySelector('a'));
}

function hasDataSemantics(table, caption) {
  return Boolean(
    caption
    || table.getAttribute('aria-label')
    || table.getAttribute('summary')
    || table.hasAttribute('itemscope')
    || table.getAttribute('itemtype'),
  );
}

function readTable(table, index, styleOf) {
  const rows = tableRows(table, styleOf);
  if (rows.length < 2 || isLayoutTable(table)) return null;
  const { grid, sawColumnOverflow } = expandRows(rows, styleOf);
  const columnCount = Math.min(MAX_COLUMNS, Math.max(0, ...grid.map((row) => row.cells.length)));
  if (grid.length < 2 || columnCount < 2) return null;

  const headerIndex = grid.findIndex((row) => row.element.parentElement?.localName === 'thead')
    ?? -1;
  const firstHeaderIndex = headerIndex >= 0
    ? headerIndex
    : (grid[0].element.querySelector('th') || Array.from(grid[0].element.children).some((cell) => cell.localName === 'th') ? 0 : -1);
  const captionElement = directCaption(table);
  const caption = normalizeText(captionElement ? visibleText(captionElement, styleOf) : table.getAttribute('aria-label') || '');
  if (firstHeaderIndex < 0 && !hasDataSemantics(table, caption)) return null;

  const header = firstHeaderIndex >= 0 ? grid[firstHeaderIndex].cells : [];
  const columns = uniqueHeaders(header, columnCount);
  const data = grid.filter((row, rowIndex) => (
    rowIndex !== firstHeaderIndex && row.element.parentElement?.localName !== 'thead'
  ));
  if (!data.length) return null;

  const limitedRows = data.slice(0, MAX_ROWS);
  const cellLimit=Math.min(1800,Math.floor(22000/columnCount));
  let clipped=caption.length>1600 || header.some(v=>v?.length>184);
  const rowObjects = limitedRows.map((row) => Object.fromEntries(columns.map((column, columnIndex) => [
    column,
    (()=>{const value=row.cells[columnIndex] ?? ''; clipped ||= value.length>cellLimit; return crop(value,cellLimit);})(),
  ])));
  const warnings = [];
  if (clipped) warnings.push('structured-value-limit-reached');
  if (sawColumnOverflow || Math.max(...grid.map((row) => row.cells.length)) > MAX_COLUMNS) warnings.push('column-limit-reached');
  if (data.length > MAX_ROWS) warnings.push('row-limit-reached');

  return {
    table: {
      id: `t${index}`,
      caption:crop(caption,1600),
      path:crop(elementPath(table),1800),
      columns,
      rows: rowObjects,
    },
    warnings, omittedRows:Math.max(0,data.length-limitedRows.length),
  };
}

function candidateTables(document, root, fallback = true) {
  const inRoot = root
    ? [...(root.localName === 'table' ? [root] : []), ...root.querySelectorAll('table')]
    : [];
  const source = inRoot.length || !fallback ? inRoot : Array.from(document.querySelectorAll('table'));
  return source.filter((table, index) => source.indexOf(table) === index && !table.parentElement?.closest('table'));
}

function addWarning(warnings, warning) {
  if (!warnings.includes(warning)) warnings.push(warning);
}

export function extractTables(document, options = {}) {
  const warnings = [];
  const tables = [];
  const candidates = candidateTables(document, options.root, options.fallback);
  let overflowTable = false;
  let omittedRows = 0;

  for (const element of candidates) {
    if (!isVisible(element, options.styleOf)) continue;
    const result = readTable(element, tables.length, options.styleOf);
    if (!result) continue;
    if (tables.length >= MAX_TABLES) {
      overflowTable = true;
      break;
    }
    tables.push(result.table);
    omittedRows += result.omittedRows;
    for (const warning of result.warnings) addWarning(warnings, warning);
  }
  if (overflowTable || tables.length >= MAX_TABLES && candidates.length > MAX_TABLES) addWarning(warnings, 'table-limit-reached');

  const budget = Number.isFinite(options.textBudget) ? Math.max(0, options.textBudget) : DEFAULT_TEXT_BUDGET;
  let textChars = 0;
  let truncated = false;
  for (const table of tables) {
    textChars += JSON.stringify({ ...table, rows: [] }).length + 1;
    const fittingRows = [];
    for (const row of table.rows) {
      const cost = JSON.stringify(row).length + 1;
      if (textChars + cost > budget) {
        truncated = true;
        continue;
      }
      fittingRows.push(row);
      textChars += cost;
    }
    if (fittingRows.length !== table.rows.length) truncated = true;
    omittedRows += table.rows.length-fittingRows.length;
    table.rows = fittingRows;
  }
  if (truncated) addWarning(warnings, 'text-budget-reached');

  return { tables, warnings, textChars, truncated, omittedRows };
}

export default extractTables;
