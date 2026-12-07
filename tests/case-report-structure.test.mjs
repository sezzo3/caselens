import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createCaseHtml } from '../panel/case-html.js';
import { serializeCase } from '../panel/export.js';

const first = 'Named authority <North> identified.';
const second = 'An independent observer confirmed the contents.';
const separate = 'Another passage records a separate observation.';
const anchor = (block_id, quote) => ({ block_id, quote });
const entity = (id, name, evidence_spans) => ({ id, name, type:'organization', mentions:1, evidence_spans });
function report(){
  const record = {
    name:'Structured case',
    entities:[
      entity('a','Authority <North>',[anchor('p',first),anchor('q',separate)]),
      entity('b','Board of independent observers',[anchor('p',second),anchor('q',separate)]),
      entity('c','Witness charter organisation',[anchor('p',first)]),
      entity('d','Private desk',[anchor('r','This quote has no public source.')]),
    ],
    events:[{ date:'2026-12-07', date_precision:'day', description:'Official statement released', entities:['a'], evidence:[anchor('p',first)] }],
    claims:[], relations:[], analyses:[{}],
  };
  const blocks = [
    {id:'p',text:first+' '+second,sourceUrl:'https://example.test/report.pdf',pageNumber:2,evidenceRow:'Section North'},
    {id:'q',text:separate,sourceUrl:'https://example.test/records'},
    {id:'r',text:'This quote has no public source.',sourceUrl:'https://user:secret@example.test/private'},
  ];
  return parseHTML(createCaseHtml(record,blocks)).document;
}

test('export has no standalone source register and keeps safe inline citations with their locations', () => {
  const document = report();
  assert.equal(document.querySelector('#sources, [href="#sources"], [href^="#source-"]'),null);
  assert.doesNotMatch(document.querySelector('.overview').textContent,/Sources/);
  assert.equal(document.querySelector('#event-1 blockquote a').getAttribute('href'),'https://example.test/report.pdf');
  assert.match(document.querySelector('#event-1 blockquote .source').textContent,/PDF page 2 · Section North/);
  assert.match(document.querySelector('#entity-4 .source').textContent,/Source link unavailable/);
  assert.doesNotMatch(document.toString(),/user:secret/);
  assert.equal(document.querySelectorAll('script, iframe, img').length,0);
});

test('timeline date and title appear in a collapsed native disclosure with saved evidence inside', () => {
  const document = report();
  const entry = document.querySelector('#timeline details.timeline-event');
  assert.ok(entry);
  assert.equal(entry.hasAttribute('open'),false);
  assert.match(entry.querySelector('summary').textContent,/2026-12-07 Official statement released/);
  assert.equal(entry.querySelector('.evidence-quote').textContent,first);
});

test('heatmap names both axes and points a count to the corresponding evidence within its disclosure', () => {
  const document = report();
  assert.deepEqual([...document.querySelectorAll('.heatmap thead .heatmap-entity-name')].map(a=>a.textContent),
    ['Authority <North>','Board of independent observers','Witness charter organisation']);
  const count = document.querySelector('.heatmap .hit a');
  assert.equal(count.textContent,'2');
  assert.equal(count.getAttribute('aria-label'),'Authority <North> and Board of independent observers: 2 shared passages');
  assert.equal(count.nextElementSibling.textContent,count.getAttribute('aria-label'));
  const target = document.getElementById(count.getAttribute('href').slice(1));
  assert.ok(target.closest('details'));
  assert.match(target.textContent,/Named authority/);
});

test('print lists each shared passage once and retains the names and distinct quotes', () => {
  const document = report();
  const print = document.querySelector('.print-correlations');
  assert.equal(print.querySelector('table'),null);
  const groups = [...print.querySelectorAll('.shared-passage')];
  assert.equal(groups.length,2);
  assert.match(groups[0].textContent,/Authority <North> · Board of independent observers · Witness charter organisation/);
  assert.deepEqual([...groups[0].querySelectorAll('.evidence-quote')].map(b=>b.textContent),[first,second]);
  assert.doesNotMatch(groups[1].textContent,/Witness charter organisation/);
  assert.equal(groups[1].querySelector('.evidence-quote').textContent,separate);
  assert.equal(document.querySelectorAll('[href^="#shared-evidence-"]').length,0);
});

test('HTML and JSON exports omit credential-bearing and unknown query links but keep public document IDs', () => {
  const safe = 'https://example.org/document?id=36220#page=1';
  const unsafe = 'https://example.org/document?session_token=never-export-this';
  const unknown = 'https://example.org/document?opaque=never-export-this';
  const blocks = [safe,unsafe,unknown].map((sourceUrl,i)=>({id:'x'+i,sourceUrl,text:'Evidence '+i}));
  const record = {name:'Privacy',entities:blocks.map((b,i)=>entity('e'+i,'Person '+i,[anchor(b.id,b.text)])),events:[],relations:[],claims:[],
    analyses:[{pageProvenance:{url:unsafe,blocks}}]};
  for (const result of [createCaseHtml(record,blocks),serializeCase(record)]) {
    assert.doesNotMatch(result,/never-export-this/);
    assert.ok(result.includes(safe));
  }
});
