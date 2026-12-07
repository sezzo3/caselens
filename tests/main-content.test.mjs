import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { Defuddle as parseDefuddle } from 'defuddle/node';
import { Readability } from '@mozilla/readability';
import { loadFixture } from './helpers/load-fixture.mjs';
import { createDefuddle, selectMainContent } from '../src/extract/main-content.js';
import { measureQuality, normalizeText } from '../src/extract/quality.js';
import { Defuddle as BrowserDefuddle, extractMainContent } from '../src/extract.js';

test('browser entry exposes callable Defuddle and orchestrates main-content selection', async () => {
  const { document, styleOf, rectOf } = await loadFixture('article.html');
  assert.equal(typeof BrowserDefuddle, 'function');
  const result = extractMainContent(document, { styleOf, rectOf });
  assert.equal(result.strategy, 'semantic');
  assert.match(result.root.textContent, /CONTENT_SENTINEL article evidence/);
});

test('semantic fixture prefers its high-quality main landmark', async () => {
  const { document, styleOf, rectOf } = await loadFixture('semantic.html');

  const result = selectMainContent(document, { styleOf, rectOf });

  assert.equal(result.strategy, 'semantic');
  assert.equal(result.root.localName, 'main');
  assert.match(result.root.textContent, /Semantic report/);
  assert.doesNotMatch(result.root.textContent, /Secondary article text/);
});

test('a link-heavy index remains readable but does not receive high extraction confidence', async () => {
  const { document, styleOf, rectOf } = await loadFixture('list-page.html');

  const result = selectMainContent(document, { styleOf, rectOf });

  assert.equal(result.strategy, 'semantic');
  assert.equal(result.root.localName, 'main');
  assert.ok(result.quality.datasetRows >= 3);
  assert.equal(result.confidence, 'low');
});

test('article fixture selects its semantic article without mutating the live document', async () => {
  const { document, styleOf, rectOf } = await loadFixture('article.html');
  const before = document.documentElement.outerHTML;
  const liveArticle = document.querySelector('article');

  const result = selectMainContent(document, { styleOf, rectOf });

  assert.equal(result.strategy, 'semantic');
  assert.equal(result.root.localName, 'article');
  assert.match(result.root.textContent, /CONTENT_SENTINEL article evidence/);
  assert.doesNotMatch(result.root.textContent, /BOILERPLATE_SENTINEL navigation/);
  assert.notEqual(result.root, liveArticle);
  assert.equal(document.documentElement.outerHTML, before);
});

test('Defuddle construction hard-requires sync mode and disables network fetches', async () => {
  const { document } = await loadFixture('article.html');
  class DefuddleStub {
    constructor(doc, options) {
      this.document = doc;
      this.options = options;
    }
  }

  assert.throws(() => createDefuddle(DefuddleStub, document), /useAsync:false/);
  assert.throws(() => createDefuddle(DefuddleStub, document, { useAsync: true }), /useAsync:false/);
  const instance = createDefuddle(DefuddleStub, document, { useAsync: false });
  await assert.rejects(instance.options.fetch('https://example.test/private'), /network disabled/);
});

test('junk Defuddle output falls through to Readability on a fresh clone', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <div id="evidence"><p>Readability selected this sufficiently long factual paragraph with relevant case evidence and useful context for the investigation.</p><p>A second detailed paragraph keeps the candidate above the quality threshold.</p></div>
  </body></html>`);
  const before = document.documentElement.outerHTML;
  let defuddleOptions;
  let readabilityOptions;

  class DefuddleStub {
    constructor(doc, options) {
      assert.notEqual(doc, document);
      defuddleOptions = options;
    }
    parse() {
      const junk = document.createElement('div');
      junk.textContent = 'junk';
      return { content: junk };
    }
  }
  class ReadabilityStub {
    constructor(doc, options) {
      assert.notEqual(doc, document);
      readabilityOptions = options;
      this.doc = doc;
    }
    parse() {
      return { content: this.doc.querySelector('#evidence') };
    }
  }

  const result = selectMainContent(document, { Defuddle: DefuddleStub, Readability: ReadabilityStub });

  assert.equal(result.strategy, 'readability');
  assert.match(result.root.textContent, /Readability selected/);
  assert.equal(defuddleOptions.useAsync, false);
  assert.equal(defuddleOptions.removeImages, true);
  assert.equal(defuddleOptions.markdown, false);
  assert.equal(defuddleOptions.debug, false);
  assert.equal(readabilityOptions.charThreshold, 140);
  assert.equal(readabilityOptions.serializer(readabilityOptions), readabilityOptions);
  assert.equal(readabilityOptions.disableJSONLD, undefined);
  assert.equal(document.documentElement.outerHTML, before);
});

test('failed parsers fall back to the best density root with low confidence', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <div id="density-evidence"><p>Short but useful case evidence survives when both parsers fail.</p></div>
  </body></html>`);
  class DefuddleStub {
    parse() { throw new Error('Defuddle failed'); }
  }
  class ReadabilityStub {
    parse() { throw new Error('Readability failed'); }
  }

  const result = selectMainContent(document, { Defuddle: DefuddleStub, Readability: ReadabilityStub });

  assert.equal(result.strategy, 'density');
  assert.equal(result.root.id, 'density-evidence');
  assert.equal(result.confidence, 'low');
  assert.deepEqual(result.warnings, ['no-candidate-met-quality-threshold']);
  assert.match(result.root.textContent, /Short but useful case evidence/);
});

test('real defuddle/node and Readability extract article fixture content offline', async () => {
  const { document, html, url } = await loadFixture('article.html');
  const fetch = () => Promise.reject(new Error('network disabled'));
  const defuddle = await parseDefuddle(html, url, {
    useAsync: false, removeImages: true, markdown: false, debug: true, fetch,
  });
  assert.match(defuddle.content, /CONTENT_SENTINEL article evidence/);
  assert.doesNotMatch(defuddle.content, /BOILERPLATE_SENTINEL navigation/);

  const clone = document.cloneNode(true);
  const readable = new Readability(clone, {
    charThreshold: 140,
    serializer: (element) => element,
  }).parse();
  assert.match(readable.content.textContent, /CONTENT_SENTINEL article evidence/);
  assert.doesNotMatch(readable.content.textContent, /BOILERPLATE_SENTINEL navigation/);
  assert.match(document.querySelector('nav').textContent, /BOILERPLATE_SENTINEL/);
});

test('Defuddle HTML string output becomes a detached DOM candidate', () => {
  const { document } = parseHTML('<!doctype html><html><body><div>short original</div></body></html>');
  class DefuddleStub {
    parse() {
      return { content: '<div id="defuddle-output"><p>Defuddle returned a long factual paragraph with enough case evidence to satisfy the content quality threshold.</p><p>This second paragraph confirms that the parser result is selected.</p></div>' };
    }
  }
  const result = selectMainContent(document, {
    Defuddle: DefuddleStub,
    parseContent: (content) => parseHTML(`<!doctype html><html><body>${content}</body></html>`).document.body,
  });
  assert.equal(result.strategy, 'defuddle');
  assert.match(result.root.textContent, /Defuddle returned/);
});

test('quality uses visibility adapters and density ranking penalizes boilerplate', async () => {
  const { document, styleOf } = await loadFixture('article.html');
  const article = document.querySelector('article');
  const quality = measureQuality(article, { styleOf });
  assert.ok(quality.chars < normalizeText(article.textContent).length, 'hidden sentinel is not counted');

  const fixture = parseHTML(`<!doctype html><html><body>
    <div class="advertisement">A much longer advertising string that would win on characters alone but must be penalized as boilerplate rather than selected as evidence.</div>
    <div id="evidence">Short factual evidence.</div>
  </body></html>`).document;
  const result = selectMainContent(fixture);
  assert.equal(result.root.id, 'evidence');
  assert.equal(result.confidence, 'low');
});
