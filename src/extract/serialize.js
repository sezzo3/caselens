const DEFAULT_BUDGET = 60_000;

function cell(value) {
  return String(value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

function blockLine(block) {
  return `[${block.id}|${block.type}|${cell(block.path)}] ${block.text}`;
}

/** Serialize complete evidence units only; all sections share one character budget. */
export function serializeExtraction(extraction, options = {}) {
  const budget = Number.isFinite(options.maxChars) ? Math.max(0, options.maxChars) : DEFAULT_BUDGET;
  const blocks = extraction.blocks || [];
  const tables = [];
  const recordSets = [];
  let text = options.prefix || '';
  let truncated = text.length > budget;
  let omittedBlocks = 0;
  let stopped = truncated;

  function append(line) {
    if (stopped || text.length + line.length + 1 > budget) {
      stopped = true;
      truncated = true;
      return false;
    }
    text += `${line}\n`;
    return true;
  }

  let blockIndex = 0;
  if (!stopped) {
    for (; blockIndex < blocks.length; blockIndex += 1) {
      if (!append(blockLine(blocks[blockIndex]))) break;
    }
  }
  omittedBlocks = blocks.length - blockIndex;

  if (!stopped) {
    for (const table of extraction.tables || []) {
      const output = { ...table, rows: [] };
      if (!append(`[${table.id}] ${cell(table.caption)} ${cell(table.path)}`.trim())
        || !append(`[${table.id}] ${table.columns.map(cell).join('\t')}`)) {
        truncated = true;
        break;
      }
      tables.push(output);
      let complete = true;
      for (const row of table.rows) {
        if (!append(`[${table.id}] ${table.columns.map((column) => cell(row[column])).join('\t')}`)) {
          complete = false;
          break;
        }
        output.rows.push(row);
      }
      if (!complete) { truncated = true; break; }
    }
  } else if ((extraction.tables || []).length || (extraction.recordSets || []).length) {
    truncated = true;
  }

  if (!stopped) {
    for (const set of extraction.recordSets || []) {
      const output = { ...set, rows: [] };
      if (!append(`[${set.id}] ${cell(set.path)} items=${set.itemCount}`)
        || !append(`[${set.id}] ${set.columns.map(cell).join('\t')}`)) {
        truncated = true;
        break;
      }
      recordSets.push(output);
      let complete = true;
      for (const row of set.rows) {
        if (!append(`[${set.id}] ${set.columns.map((column) => cell(row[column])).join('\t')}`)) {
          complete = false;
          break;
        }
        output.rows.push(row);
      }
      if (!complete) { truncated = true; break; }
    }
  } else if ((extraction.recordSets || []).length) {
    truncated = true;
  }

  return { text, truncated, omittedBlocks, tables, recordSets };
}

/** Prefix every captured page and never reset the 60k budget between pages. */
export function serializePages(pages, options = {}) {
  const budget = Number.isFinite(options.maxChars) ? Math.max(0, options.maxChars) : DEFAULT_BUDGET;
  let text = '';
  let truncated = false;
  let omittedBlocks = 0;
  const outputPages = [];
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    const prefix = `[Page ${index + 1}: ${page.url}]\n`;
    if (text.length + prefix.length > budget) {
      truncated = true;
      omittedBlocks += pages.slice(index).reduce((sum, item) => sum + (item.blocks || []).length, 0);
      break;
    }
    const serialized = serializeExtraction(page, { maxChars: budget - text.length, prefix });
    text += serialized.text;
    outputPages.push({ ...page, tables: serialized.tables, recordSets: serialized.recordSets });
    if (serialized.truncated) {
      truncated = true;
      omittedBlocks += serialized.omittedBlocks
        + pages.slice(index + 1).reduce((sum, item) => sum + (item.blocks || []).length, 0);
      break;
    }
  }
  return { text, truncated, omittedBlocks, pages: outputPages };
}

export default serializeExtraction;
