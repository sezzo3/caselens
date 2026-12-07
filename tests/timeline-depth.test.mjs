import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { packTimeline, render } from '../panel/charts/timeline.js';

test('timeline preserves true positions and separates crowded labels into lanes', () => {
  const points = [30, 33, 35, 60, 400, 402, 403, 404].map((x,index)=>({x,index}));
  const {markers,clusters}=packTimeline(points);
  assert.equal(clusters.length,0);
  assert.deepEqual(markers.map(({x})=>x),points.map(({x})=>x));
  for (const mark of markers) {
    for (const other of markers.filter(other=>other.index!==mark.index && other.lane===mark.lane)) {
      assert.ok(Math.abs(mark.x-other.x)>=31);
    }
  }
});

test('dense same-date events keep their full list while the timeline stays bounded', () => {
  const {document,window}=parseHTML('<div id="chart"></div>');
  const host=document.querySelector('#chart');
  const events=Array.from({length:40},(_,i)=>({
    id:`e${i}`,date:'2026-01-20',precision:'day',description:`Event ${i+1}`,evidence:[{quote:`Source ${i+1}`}],
  }));
  const clean=render(host,events,{width:320});
  try {
    assert.equal(host.querySelectorAll('.timeline-list .finding-card').length,40);
    assert.equal(host.querySelectorAll('circle.event').length,7);
    const marker=host.querySelector('.timeline-cluster circle');
    assert.match(marker.getAttribute('aria-label'),/33 additional events, 2026-01-20 to 2026-01-20/);
    assert.equal(host.querySelectorAll('radialGradient').length,2);
    marker.dispatchEvent(new window.Event('pointerenter',{bubbles:true}));
    assert.match(host.querySelector('.chart-tooltip').textContent,/Source 8/);
    assert.ok(Number(host.querySelector('svg').getAttribute('height'))<320);
  } finally {clean();}
});

test('Timeline opens with the chart and zoom above the evidence list', () => {
  const {document}=parseHTML('<div id="chart"></div>');
  const host=document.querySelector('#chart');
  const events=['2026-01-20','2026-01-28'].map((date,i)=>({
    id:`e${i}`,date,precision:'day',description:`Event ${i+1}`,evidence:[{quote:`Source ${i+1}`}],
  }));
  const clean=render(host,events,{width:320});
  try {
    const order=[...host.children];
    assert.ok(order.indexOf(host.querySelector('.timeline-chart'))<order.indexOf(host.querySelector('.reset-timeline')));
    assert.ok(order.indexOf(host.querySelector('.reset-timeline'))<order.indexOf(host.querySelector('.timeline-list')));
    assert.equal(host.querySelectorAll('.timeline-list .finding-card').length,2);
  } finally { clean(); }
});

test('Timeline starts compact and activating a chart marker opens only its evidence', () => {
  const {document,window}=parseHTML('<main></main>');
  const host=document.querySelector('main');
  const dispose=render(host,[{
    id:'test',date:'2026-12-06',precision:'day',description:'Public statement issued',
    evidence:[{quote:'Exact saved quote'}],
  }],{width:360});
  const details=host.querySelector('.timeline-disclosure');
  assert.equal(details.hasAttribute('open'),false);
  assert.match(details.querySelector('summary').textContent,/2026-12-06.*Public statement issued/);
  host.querySelector('.timeline-event circle').dispatchEvent(new window.Event('click'));
  assert.equal(details.open,true);
  assert.match(details.querySelector('blockquote').textContent,/Exact saved quote/);
  dispose();
});
