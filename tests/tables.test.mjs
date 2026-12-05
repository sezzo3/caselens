import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { loadFixture } from './helpers/load-fixture.mjs';
import { extractTables } from '../src/extract/tables.js';

function options(document, extra = {}) {
  return {
    styleOf: (element) => ({
      display: element?.hasAttribute?.('data-test-hidden') ? 'none' : 'block',
      visibility: element?.hasAttribute?.('data-test-hidden') ? 'hidden' : 'visible',
    }),
    url: 'https://example.test/tables',
    ...extra,
  };
}

test('extracts caption, unique headers and span-aware row objects from the main root', async () => {
  const { document, styleOf } = await loadFixture('tables.html');
  const result = extractTables(document, { root: document.querySelector('main'), styleOf });

  assert.equal(result.tables.length, 1);
  const [table] = result.tables;
  assert.equal(table.id, 't0');
  assert.equal(table.caption, 'Case expenditures');
  assert.equal(table.path, '#evidence');
  assert.deepEqual(table.columns, ['Name', 'Amount', 'Amount_2']);
  assert.deepEqual(table.rows, [
    { Name: 'Alpha', Amount: '100', Amount_2: '100' },
    { Name: 'Beta', Amount: '200', Amount_2: 'USD' },
    { Name: 'Beta', Amount: '', Amount_2: 'Pending' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /images\.invalid|\.jpg|src=/i);
});

test('falls back to visible document tables and excludes hidden and nested-menu tables', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <table data-test-hidden><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>
    <table class="nested-menu"><tr><th>Menu</th><th>Links</th></tr><tr><td><ul><li><a href="/">Home</a></li></ul></td><td>Navigation</td></tr></table>
    <table aria-label="People"><tr><td>Ada</td><td>Research</td></tr><tr><td>Grace</td><td>Engineering</td></tr></table>
  </body></html>`);

  const result = extractTables(document, options(document));
  assert.equal(result.tables.length, 1);
  assert.equal(result.tables[0].caption, 'People');
  assert.deepEqual(result.tables[0].columns, ['column_1', 'column_2']);
  assert.deepEqual(result.tables[0].rows[1], { column_1: 'Grace', column_2: 'Engineering' });
});

test('uses first-row th headers when no thead exists and normalizes whitespace', () => {
  const { document } = parseHTML(`<!doctype html><html><body><table>
    <tr><th> Name </th><th>Role</th></tr>
    <tr><td> Ada\n   Lovelace </td><td></td></tr>
    <tr><td>Grace Hopper</td><td>Rear\n admiral</td></tr>
  </table></body></html>`);
  const [table] = extractTables(document).tables;
  assert.deepEqual(table.columns, ['Name', 'Role']);
  assert.deepEqual(table.rows[0], { Name: 'Ada Lovelace', Role: '' });
  assert.equal(table.rows[1].Role, 'Rear admiral');
});

test('enforces table, column and row caps with warnings', () => {
  const { document } = parseHTML('<!doctype html><html><body></body></html>');
  for (let index = 0; index < 51; index += 1) {
    const table = document.createElement('table');
    table.innerHTML = '<tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr>';
    document.body.appendChild(table);
  }
  const cappedTables = extractTables(document);
  assert.equal(cappedTables.tables.length, 50);
  assert.ok(cappedTables.warnings.includes('table-limit-reached'));

  const wide = parseHTML(`<!doctype html><html><body><table><tr>${'<th>H</th>'.repeat(101)}</tr><tr>${'<td>x</td>'.repeat(101)}</tr><tr>${'<td>y</td>'.repeat(101)}</tr></table></body></html>`).document;
  const cappedColumns = extractTables(wide);
  assert.equal(cappedColumns.tables[0].columns.length, 100);
  assert.ok(cappedColumns.warnings.includes('column-limit-reached'));

  const tall = parseHTML(`<!doctype html><html><body><table><tr><th>A</th><th>B</th></tr>${'<tr><td>x</td><td>y</td></tr>'.repeat(501)}</table></body></html>`).document;
  const cappedRows = extractTables(tall);
  assert.equal(cappedRows.tables[0].rows.length, 500);
  assert.ok(cappedRows.warnings.includes('row-limit-reached'));
});

test('keeps only whole rows that fit the supplied shared text budget', () => {
  const { document } = parseHTML(`<!doctype html><html><body><table><tr><th>Name</th><th>Value</th></tr>
    ${Array.from({ length: 8 }, (_, i) => `<tr><td>Row ${i}</td><td>${'evidence '.repeat(20)}</td></tr>`).join('')}
  </table></body></html>`);
  const full = extractTables(document);
  const bounded = extractTables(document, { textBudget: 500 });
  assert.ok(bounded.tables[0].rows.length > 0);
  assert.ok(bounded.tables[0].rows.length < full.tables[0].rows.length);
  assert.ok(bounded.textChars <= 500);
  assert.equal(bounded.truncated, true);
  assert.ok(bounded.warnings.includes('text-budget-reached'));
});
