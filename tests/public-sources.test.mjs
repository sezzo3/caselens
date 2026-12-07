import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { createPublicSources, researchDestination } from '../panel/public-sources.js';

const html = readFileSync(new URL('../panel/index.html',import.meta.url),'utf8');
const result = {
  extraction:{url:'https://example.com/public',title:'Public statement'},
  analysisParts:[{
    events:[{date:'2026-12-06',description:'Published <script> details.',evidence:[{quote:'Quoted <img> text'}]}],
    claims:[{statement:'An account disagreed.'}],
    entities:[{name:'An authority',type:'organisation'}],
    relations:[{label:'Published a statement'}],
  }],
};

function panel(overrides = {}) {
  const {document,window} = parseHTML(html);
  const root = document.querySelector('#public-research');
  const get = name => root.querySelector('[data-research="' + name + '"]');
  const opened = [], saved = [], reviews = [];
  const controller = createPublicSources(root,{
    openTab: async url => {opened.push(url);},
    save: async draft => {saved.push(draft);},
    review: () => {reviews.push(true);},
    ...overrides,
  });
  const choose = value => {
    for (const choice of root.querySelectorAll('input[type=radio]')) choice.checked = choice.value === value;
    root.querySelector('input:checked')?.dispatchEvent(new window.Event('change'));
    // Linkedom does not mirror the checked property through :checked selectors.
    root.querySelector('input[value="' + value + '"]').dispatchEvent(new window.Event('change'));
  };
  const submit = () => get('options').dispatchEvent(new window.Event('submit',{cancelable:true}));
  return {root,get,controller,opened,saved,reviews,choose,submit};
}

test('fixed HTTPS destinations receive only the manually chosen query or public URL', () => {
  const google = new URL(researchDestination('google','transnet & event'));
  assert.equal(google.hostname,'www.google.com');
  assert.deepEqual([...google.searchParams],[['q','transnet & event']]);
  const publicPage = 'https://www.transnet.net/getFile.ashx?id=36220#page=1';
  assert.equal(researchDestination('wayback',publicPage),'https://web.archive.org/web/*/https://www.transnet.net/getFile.ashx?id=36220');
  assert.equal(researchDestination('archive','https://example.com/a'),'https://archive.ph/https://example.com/a');
  for (const url of ['file:///tmp/file','javascript:alert(1)','https://u:p@example.com','http://127.1/a','http://[::1]/a',
    'https://localhost.','https://host.lan.','https://name.internal','https://host','https://example.com:8443/a',
    'https://example.com/a?access_token=secret']) assert.throws(() => researchDestination('wayback',url));
  assert.throws(() => researchDestination('__proto__','test'));
});

test('selection and typing do not search; Start only opens the selected tool and never reviews or saves', async () => {
  const p = panel();
  assert.equal(p.root.hidden,true);
  p.controller.setAvailable(true);
  p.get('toggle').click();
  p.choose('archive');
  p.get('input').value = 'https://example.com/old';
  assert.match(p.get('destination').textContent,/archive\.ph/);
  assert.deepEqual(p.opened,[]);
  p.submit();
  await Promise.resolve();
  assert.deepEqual(p.opened,['https://archive.ph/https://example.com/old']);
  assert.equal(p.get('input').value,'');
  assert.deepEqual(p.reviews,[]);
  assert.deepEqual(p.saved,[]);
});

test('a public-page review remains in memory until explicit Save; discard and case reset drop it', async () => {
  const p = panel();
  p.controller.setAvailable(true);
  p.get('toggle').click();
  p.get('review').click();
  assert.equal(p.reviews.length,1);
  p.controller.stage(result,'case-one');
  assert.equal(p.controller.hasDraft(),true);
  assert.equal(p.get('candidate').hidden,false);
  assert.match(p.get('candidate-body').textContent,/2026-12-06 · Published <script> details/);
  assert.match(p.get('candidate-body').textContent,/Quoted <img> text/);
  assert.equal(p.get('candidate-body').querySelectorAll('img, script').length,0);
  assert.deepEqual(p.saved,[]);
  p.get('discard').click();
  assert.equal(p.controller.hasDraft(),false);
  assert.equal(p.get('candidate-body').textContent,'');
  p.controller.stage(result,'case-one');
  p.controller.reset();
  assert.equal(p.controller.hasDraft(),false);
  assert.equal(p.get('options').hidden,true);
  p.controller.stage(result,'case-two');
  p.get('save').click();
  p.get('save').click();
  await Promise.resolve();
  assert.deepEqual(p.saved,[{result,caseId:'case-two'}]);
  assert.equal(p.controller.hasDraft(),false);
});

test('archive and search prevent common tokens and unexpected URL parameters from leaving CaseLens', () => {
  for (const param of ['session_token','apiToken','jwt','code','pwd','bearer','otp','opaque']) {
    const link='https://example.com/a?'+param+'=example-secret';
    for (const tool of ['archive','wayback','google']) assert.throws(()=>researchDestination(tool,link),/sign-in|access/);
  }
  assert.throws(()=>researchDestination('google','case bearer abc.example'),/sign-in/);
  assert.equal(new URL(researchDestination('google','see https://example.com/doc?id=42#private')).searchParams.get('q'),'see https://example.com/doc?id=42');
  assert.equal(researchDestination('archive','https://example.com/doc?id=42&utm_campaign=test'),'https://archive.ph/https://example.com/doc?id=42');
});
