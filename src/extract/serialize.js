const DEFAULT_BUDGET = 60_000;
const BLOCK_LIMIT = 2_000;

export function splitEvidence(text, limit = 1800) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + limit);
    if (end < text.length) {
      const floor = start + Math.floor(limit * 0.6);
      let boundary = end;
      while (boundary > floor && !/\s/u.test(text[boundary - 1])) boundary--;
      if (boundary > floor) end = boundary;
      else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    chunks.push(text.slice(start,end));
    start=end;
  }
  return chunks;
}

function cell(value) {
  return String(value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

function blockLine(block) {
  return `[${block.id}|${block.type}|${cell(block.path)}] ${block.text}`;
}

/** Serialize complete evidence units only; all sections share one character budget. */
export function serializeExtraction(extraction, options = {}) {
  const budget = Number.isFinite(options.maxChars) ? Math.max(0, options.maxChars) : DEFAULT_BUDGET;
  const blocks = (extraction.blocks || []).flatMap(block => {
    const pieces = splitEvidence(block.text);
    return pieces.map((text,index)=>({...block,text,path:block.path.slice(0,1800),
      id:index ? `${block.id}-part-${index+1}` : block.id}));
  });
  const includedBlocks = [];
  const tables = [];
  const recordSets = [];
  let text = options.prefix || '';
  let truncated = text.length > budget;
  if (truncated) text = '';

  function append(lines) {
    const item = lines.join('\n')+'\n';
    if (text.length + item.length > budget) {truncated=true;return false;}
    text += item;
    return true;
  }

  for (const block of blocks) {
    if (includedBlocks.length >= BLOCK_LIMIT) {truncated=true;break;}
    if (append([blockLine(block)])) includedBlocks.push(block);
  }
  const omittedBlocks = blocks.length - includedBlocks.length;
  function appendSets(source,output,heading) {
    for(const set of source) {
      if(!set.rows.length)continue;
      const selected={...set,rows:[]};
      for(const row of set.rows) {
        const rowLine=`[${set.id}] ${set.columns.map(column=>cell(row[column])).join('\t')}`;
        if(!selected.rows.length){
          if(!append([heading(set),`[${set.id}] ${set.columns.map(cell).join('\t')}`,rowLine]))continue;
          output.push(selected);
        } else if(!append([rowLine]))continue;
        selected.rows.push(row);
      }
    }
  }
  appendSets(extraction.tables||[],tables,table=>`[${table.id}] ${cell(table.caption)} ${cell(table.path)}`.trim());
  appendSets(extraction.recordSets||[],recordSets,set=>`[${set.id}] ${cell(set.path)} items=${set.itemCount}`);
  const count = sets => sets.reduce((n,set)=>n+set.rows.length,0);
  return { text, truncated, omittedBlocks, blocks:includedBlocks, tables, recordSets,
    omittedRows:count(extraction.tables || []) + count(extraction.recordSets || []) - count(tables) - count(recordSets) };
}

/** Prefix every captured page and never reset the 60k budget between pages. */
export function serializePages(pages, options = {}) {
  const budget = Number.isFinite(options.maxChars) ? Math.max(0, options.maxChars) : DEFAULT_BUDGET;
  let text = '';
  let truncated = false;
  let omittedBlocks = 0, omittedRows = 0;
  const outputPages = [];
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    const prefix = `[Page ${index + 1}: ${page.url}]\n`;
    if (text.length + prefix.length > budget) {
      truncated = true;
      omittedBlocks += pages.slice(index).reduce((sum, item) => sum + (item.blocks || []).length, 0);
      omittedRows += pages.slice(index).reduce((sum,item)=>sum+[...(item.tables||[]),...(item.recordSets||[])].reduce((n,set)=>n+set.rows.length,0),0);
      break;
    }
    const serialized = serializeExtraction(page, { maxChars: budget - text.length, prefix });
    text += serialized.text;
    outputPages.push({ ...page, blocks:serialized.blocks, tables:serialized.tables, recordSets:serialized.recordSets,
      text:serialized.text.slice(prefix.length), truncated:Boolean(page.truncated || serialized.truncated),
      omittedBlocks:(page.omittedBlocks || 0) + serialized.omittedBlocks });
    omittedRows += serialized.omittedRows;
    omittedBlocks += serialized.omittedBlocks;
    truncated ||= serialized.truncated || Boolean(page.truncated);
  }
  return { text, truncated, omittedBlocks, omittedRows, pages: outputPages };
}

export default serializeExtraction;
