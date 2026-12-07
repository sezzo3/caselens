import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { loadFixture } from './helpers/load-fixture.mjs';

// F1 regression fixture is exercised through detectRecords and the full pipeline.
import { detectRecords } from '../src/extract/records.js';
import { cssSelector, xpathSelector } from '../src/extract/selectors.js';

async function cards() {
  const fixture = await loadFixture('cards.html');
  return { ...fixture, options: { styleOf: fixture.styleOf, rectOf: fixture.rectOf, url: fixture.url } };
}

test('structurally similar cards beat navigation and produce stable absolute-link columns', async () => {
  const { document, options } = await cards();
  const result = detectRecords(document, options);

  assert.equal(result.recordSets.length, 1, 'only the dominant set is serialized');
  const [set] = result.recordSets;
  assert.equal(set.path, '#results');
  assert.equal(set.itemCount, 6, 'the 30% width outlier remains and the hidden card is ignored');
  assert.equal(set.rows.length, 6);
  assert.deepEqual(set.columns, ['title', 'price', 'time', 'link']);
  assert.deepEqual(set.rows[0], {
    title: 'Case Alpha', price: '$100', time: '2026-01-01', link: 'https://example.test/alpha',
  });
  assert.equal(set.rows[5].title, 'Case Zeta');
  assert.equal(set.rows[5].link, 'https://example.test/zeta');
  assert.ok(result.previews.length <= 5);
  assert.equal(result.previews[0].path, '#results', 'navigation ranks below the cards');
});

test('an explicit seed selects its repeating ancestor without relying on generated classes', async () => {
  const { document, options } = await cards();
  const seed = document.querySelector('article:nth-of-type(3) h2');
  const result = detectRecords(document, { ...options, seedElement: seed });
  assert.equal(result.recordSets[0].path, '#results');
  assert.equal(result.recordSets[0].rows[2].title, 'Case Gamma');
});

test('class-name churn preserves rows and session-only CSS and XPath selectors', async () => {
  const { document, options } = await cards();
  const firstCard = document.querySelector('#results article');
  const css = cssSelector(firstCard);
  const xpath = xpathSelector(firstCard);
  const before = detectRecords(document, options).recordSets[0].rows;

  for (const [index, card] of Array.from(document.querySelectorAll('#results article')).entries()) {
    card.setAttribute('class', `generated-${index}-changed`);
  }
  const after = detectRecords(document, options).recordSets[0].rows;
  assert.deepEqual(after, before);
  assert.equal(document.querySelector(css), firstCard);
  assert.doesNotMatch(css, /x91|generated/);
  assert.match(xpath, /@id=['"]results['"]/);
});

test('sparse and duplicate-value columns are removed', () => {
  const { document } = parseHTML(`<!doctype html><html><body><div id="items">${
    Array.from({ length: 6 }, (_, index) => `<article><h2>Title ${index}</h2><span>${index === 0 ? 'only once' : ''}</span><div><h2>Title ${index}</h2></div></article>`).join('')
  }</div></body></html>`);
  const [set] = detectRecords(document).recordSets;
  assert.deepEqual(set.columns, ['title']);
  assert.equal(set.rows.length, 6);
});

test('F-A: a class-less bare-link list cannot outrank six real cards', async () => {
  const fixture = await loadFixture('cards.html');
  const list = fixture.document.createElement('ul');
  for (let index = 0; index < 20; index += 1) {
    const item = fixture.document.createElement('li');
    const link = fixture.document.createElement('a');
    link.setAttribute('href', `/nav/${index}`);
    link.textContent = `Navigation ${index}`;
    item.append(link);
    list.append(item);
  }
  fixture.document.querySelector('main').prepend(list);
  const result = detectRecords(fixture.document, { styleOf: fixture.styleOf, rectOf: fixture.rectOf, url: fixture.url });
  assert.equal(result.recordSets[0].path, '#results');
  assert.equal(result.recordSets[0].itemCount, 6);
  assert.equal(result.previews.some((set) => set.columns.length === 1 && set.columns[0] === 'link'), false);
});

test('F-C: warnings aggregate from viable candidates outside the top five', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    ${Array.from({ length: 6 }, (_, group) => `<section>${Array.from({ length: 14 }, (_, row) => `<article><h2>Long ${group}-${row}</h2><time datetime="2026-01-01">January 1</time><p>${'evidence '.repeat(20)}</p></article>`).join('')}</section>`).join('')}
    <div id="wide" class="sidebar">${Array.from({ length: 3 }, (_, row) => `<article><h2>Title ${row}</h2>${Array.from({ length: 55 }, (_, column) => `<span>value-${row}-${column}</span>`).join('')}</article>`).join('')}</div>
  </body></html>`);
  const result = detectRecords(document);
  assert.equal(result.previews.length, 5);
  assert.equal(result.previews.some((set) => set.path === '#wide'), false);
  assert.ok(result.warnings.includes('record-column-limit-reached'));
});

test('F1: bare-text article and div items become single-value record columns', async () => {
  const fixture = await loadFixture('bare-text-items.html');
  const result = detectRecords(fixture.document, { root: fixture.document.querySelector('#feed'), ...fixture.adapters });
  assert.deepEqual(result.recordSets[0].columns, ['value']);
  assert.deepEqual(result.recordSets[0].rows.map((row) => row.value), [
    'Alpha posted direct evidence', 'Beta posted direct evidence', 'Gamma posted direct evidence',
  ]);
  const divResult = detectRecords(fixture.document, { root: fixture.document.querySelector('#rows'), ...fixture.adapters });
  assert.equal(divResult.recordSets[0].rows.length, 3);
  assert.equal(divResult.recordSets[0].rows[2].value, 'Third bare div row');
});

test('record rows and columns are capped with warnings', () => {
  const wide = parseHTML(`<!doctype html><html><body><div>${
    Array.from({ length: 4 }, (_, row) => `<article><h2>Title ${row}</h2>${Array.from({ length: 55 }, (_, column) => `<span>value-${row}-${column}</span>`).join('')}</article>`).join('')
  }</div></body></html>`).document;
  const wideResult = detectRecords(wide);
  assert.equal(wideResult.recordSets[0].columns.length, 50);
  assert.ok(wideResult.warnings.includes('record-column-limit-reached'));

  const tall = parseHTML(`<!doctype html><html><body><div>${
    Array.from({ length: 501 }, (_, row) => `<article><h2>Title ${row}</h2><span>Value ${row}</span></article>`).join('')
  }</div></body></html>`).document;
  const tallResult = detectRecords(tall);
  assert.equal(tallResult.recordSets[0].rows.length, 500);
  assert.equal(tallResult.recordSets[0].itemCount, 501);
  assert.ok(tallResult.warnings.includes('record-row-limit-reached'));
});