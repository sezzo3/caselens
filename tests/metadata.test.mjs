import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFixture } from './helpers/load-fixture.mjs';
import { parseHTML } from 'linkedom';
import { extractMetadata } from '../src/extract/metadata.js';

async function metadataResult() {
  const fixture = await loadFixture('metadata.html', { url: 'https://example.test/news/original' });
  return extractMetadata(fixture.document, { url: fixture.url, styleOf: fixture.styleOf });
}

test('structured metadata follows precedence and resolves canonical and OG image', async () => {
  const result = await metadataResult();
  assert.equal(result.title, 'JSON-LD article title');
  assert.equal(result.author, 'Grace Hopper');
  assert.equal(result.publishedAt, '2026-02-03T04:05:06Z');
  assert.equal(result.modifiedAt, '2026-02-04T04:05:06Z');
  assert.equal(result.canonicalUrl, 'https://example.test/story/canonical');
  assert.equal(result.siteName, 'CaseLens News');
  assert.equal(result.description, 'Open Graph description');
  assert.deepEqual(result.image, {
    url: 'https://example.test/assets/og-cover.jpg',
    alt: 'Cover illustration',
  });
  assert.equal(result.sourceType, 'news');
});

test('JSON-LD Person and microdata Event become untrusted analysis hints', async () => {
  const result = await metadataResult();
  const person = result.analysisHints.entities.find((entity) => entity.name === 'Grace Hopper');
  assert.equal(person?.type, 'Person');
  assert.equal(person?.source, 'json-ld');

  const event = result.analysisHints.events.find((item) => item.name === 'Metadata Summit');
  assert.equal(event?.type, 'Event');
  assert.equal(event?.source, 'microdata');
  assert.equal(event?.startDate, '2026-05-06T07:08:09Z');
  assert.deepEqual(event?.location, { type: 'Place', name: 'Convention Centre' });
  assert.deepEqual(event?.organizer, { type: 'Organization', name: 'CaseLens Org' });
});

test('malformed and prototype-bearing JSON is inert and only OG supplies image URLs', async () => {
  const result = await metadataResult();
  assert.equal({}.polluted, undefined);
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /__proto__|constructor|prototype/);
  assert.doesNotMatch(serialized, /schema-must-not-appear|twitter-must-not-appear|inline-must-not-appear/);
  assert.equal(result.metadata.jsonLd.length, 3, 'two graph nodes plus one valid Article; malformed JSON ignored');
  assert.equal(result.metadata.microdata[0].type, 'Event');
});

test('hidden scoped items and form or editable values are excluded', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <div itemscope itemtype="https://schema.org/Event" data-test-hidden="true"><span itemprop="name">HIDDEN_SECRET</span></div>
    <div itemscope itemtype="https://schema.org/Event" id="visible">
      <input itemprop="name" value="INPUT_SECRET"><textarea itemprop="description">TEXTAREA_SECRET</textarea>
      <span itemprop="location" contenteditable="true">EDITABLE_SECRET</span>
      <span itemprop="organizer">Visible organizer</span>
    </div>
  </body></html>`);
  const result = extractMetadata(document, { url: 'https://example.test/' });
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /HIDDEN_SECRET|INPUT_SECRET|TEXTAREA_SECRET|EDITABLE_SECRET/);
  assert.equal(result.metadata.microdata.length, 1);
  assert.equal(result.metadata.microdata[0].properties.organizer, 'Visible organizer');
});

test('microdata ClaimReview projects its reviewed claim, nested author and rating', () => {
  const { document } = parseHTML(`<!doctype html><html><body>
    <div itemscope itemtype="https://schema.org/ClaimReview">
      <span itemprop="claimReviewed">A checkable claim</span>
      <div itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="name">Case Critic</span></div>
      <div itemprop="reviewRating" itemscope itemtype="https://schema.org/Rating"><meta itemprop="ratingValue" content="4"></div>
    </div>
  </body></html>`);
  const result = extractMetadata(document, { url: 'https://example.test/' });
  assert.deepEqual(result.analysisHints.claims, [{
    type: 'ClaimReview', claimReviewed: 'A checkable claim', author: 'Case Critic',
    reviewRating: { type: 'Rating', properties: { ratingValue: '4' } }, source: 'microdata',
  }]);
});
