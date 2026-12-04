import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { loadFixture } from './helpers/load-fixture.mjs';
import { stripBoilerplate } from '../src/extract/boilerplate.js';
import { visibleText } from '../src/extract/quality.js';

async function cleanFixture(name, selector, options = {}) {
  const fixture = await loadFixture(name);
  const clone = fixture.document.cloneNode(true);
  const root = clone.querySelector(selector);
  const result = stripBoilerplate(root, {
    originalDocument: fixture.document,
    document: clone,
    styleOf: fixture.styleOf,
    rectOf: fixture.rectOf,
    ...options,
  });
  return { ...result, original: fixture.document, clone, fixture };
}

test('article boilerplate is removed while byline and in-article notes survive', async () => {
  const result = await cleanFixture('boilerplate.html', 'article');
  const cloneText = result.clone.documentElement.textContent;
  assert.doesNotMatch(cloneText, /BOILERPLATE_SENTINEL/);
  assert.match(result.root.querySelector('header').textContent, /Byline preserved/);
  assert.match(result.root.querySelector('aside[role="note"]').textContent, /in-article note remains/);
  assert.match(result.root.textContent, /CONTENT_SENTINEL article body remains/);
  assert.equal(result.clone.querySelector('footer'), null);
  assert.equal(result.clone.querySelector('nav'), null);
  assert.ok(result.debug.removed >= 7);
  assert.ok(result.debug.reasons.pattern);
  assert.ok(result.debug.reasons['global-landmark']);
  assert.doesNotMatch(JSON.stringify(result.debug), /BOILERPLATE_SENTINEL|cookie consent|sharing/);
  assert.match(result.original.documentElement.textContent, /BOILERPLATE_SENTINEL cookie consent/);
});

test('unsafe subtrees are removed without revealing hidden paywalled text', async () => {
  const { document, styleOf, rectOf } = await loadFixture('paywall.html');
  const clone = document.cloneNode(true);
  const result = stripBoilerplate(clone.querySelector('article'), {
    originalDocument: document, document: clone, styleOf, rectOf,
  });
  const visible = visibleText(result.root, styleOf);
  assert.match(visible, /CONTENT_SENTINEL visible excerpt remains/);
  assert.doesNotMatch(visible, /HIDDEN_SENTINEL|BOILERPLATE_SENTINEL/);
  assert.equal(result.root.querySelector('.paywall'), null);
  const hidden = result.root.querySelector('[data-test-hidden]');
  assert.ok(hidden, 'hidden full text is not deleted or exposed by CSS changes');
  assert.match(hidden.getAttribute('style'), /display:none/);
  assert.doesNotMatch(JSON.stringify(result.debug), /HIDDEN_SENTINEL|subscription wall/);
});

test('forum posts and replies remain evidence while the global sidebar is removed', async () => {
  const { document, styleOf, rectOf } = await loadFixture('forum.html');
  const replies = document.createElement('section');
  replies.className = 'comments';
  replies.textContent = 'CONTENT_SENTINEL forum replies are evidence.';
  document.querySelector('main').append(replies);
  const clone = document.cloneNode(true);
  const result = stripBoilerplate(clone.querySelector('main'), {
    originalDocument: document, document: clone, styleOf, rectOf,
  });
  assert.equal(result.root.querySelectorAll('.forum-post').length, 2);
  assert.match(result.root.querySelector('.comments').textContent, /forum replies are evidence/);
  assert.equal(clone.querySelector('.sidebar'), null);
  assert.match(result.root.textContent, /first forum post remains/);
});

test('fixed and sticky removal requires small, link-dense, or pattern-matched UI', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <article><p>Selected article evidence.</p><div class="modal" data-test-position="fixed">Pattern matched overlay.</div></article>
    <div id="small-sticky" data-test-position="sticky">Small sticky UI</div>
    <div id="large-fixed" data-test-position="fixed">This substantive fixed-position case note is deliberately long enough to preserve because it contains factual evidence rather than a small navigation or overlay control, and removing it would lose important source material for the investigation.</div>
  </body></html>`);
  const clone = document.cloneNode(true);
  const styleOf = (element) => ({ display: 'block', visibility: 'visible', position: element.getAttribute('data-test-position') || 'static' });
  const result = stripBoilerplate(clone.querySelector('article'), { originalDocument: document, document: clone, styleOf });
  assert.equal(clone.querySelector('#small-sticky'), null);
  assert.equal(clone.querySelector('.modal'), null);
  assert.match(clone.querySelector('#large-fixed').textContent, /substantive fixed-position case note/);
});
