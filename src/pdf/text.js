/** Convert PDF.js text items without reordering their content-stream reading order. */
export function pdfItemsToLines(items, pageNumber) {
  const lines = [];
  let current = '';
  let previousY = null;

  function flush() {
    const text = current.replace(/[\t\r\n ]+/g, ' ').trim();
    if (text) lines.push({ text, pageNumber });
    current = '';
  }

  for (const item of items || []) {
    const value = typeof item?.str === 'string' ? item.str : '';
    const y = Array.isArray(item?.transform) && Number.isFinite(item.transform[5]) ? item.transform[5] : null;
    if (current && y !== null && previousY !== null && y !== previousY) flush();
    current += value;
    previousY = y;
    if (item?.hasEOL) flush();
  }
  flush();
  return lines;
}

export default pdfItemsToLines;
