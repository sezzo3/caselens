import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { render } from '../panel/charts/graph.js';

function enableDialog(container) {
  const el = container.querySelector('.entity-reader');
  el.showModal = () => { el.open = true; };
  el.close = () => { el.open = false; };
  return el;
}
function graph(count) {
  const {document,window} = parseHTML('<main></main>');
  const container = document.querySelector('main');
  const nodes = Array.from({length:count}, (_,i)=>({
    id:'n'+i, name:'Investigation witness and source document '+i,
    type: i % 2 ? 'person' : 'document', confidence:.8, mentions:i+1,
    evidence:[{quote:'Exact evidence '+i}],
  }));
  const links = count > 1 ? [{source:'n0',target:'n1',kind:'other',label:'Reported connection',
    confidence:.8,evidence:[{quote:'Exact link evidence'}]}] : [];
  return {container,window,data:{nodes,links}};
}

test('entity graph uses local gradients, a perspective plane and cast shadows without mutating case evidence', () => {
  const {container,data,window} = graph(3);
  const snapshot = structuredClone(data);
  const cleanup = render(container,data,{width:420,height:315});
  assert.deepEqual(data,snapshot);
  assert.equal(container.querySelectorAll('radialGradient').length,3);
  const circle=container.querySelector('.entity-node circle');
  assert.match(circle.getAttribute('style'), /url\(#entity-scene-\d+-sphere-\d+\)/);
  assert.ok(container.querySelector('.graph-depth-plane'));
  assert.equal(container.querySelectorAll('svg ellipse').length,3);
  const link=container.querySelector('.relation');
  const reader = enableDialog(container);
  link.dispatchEvent(new window.Event('click'));
  assert.match(reader.textContent,/Exact link evidence/);
  const transforms=Array.from(container.querySelectorAll('.entity-node'),n=>n.getAttribute('transform'));
  cleanup();
  render(container,data,{width:420,height:315})();
  assert.deepEqual(Array.from(container.querySelectorAll('.entity-node'),n=>n.getAttribute('transform')),transforms);
});

test('crowded entity graphs keep fewer labels visible while every node remains focusable with full evidence', () => {
  const {container,data,window} = graph(38);
  const cleanup=render(container,data,{width:360,height:380});
  const labels=[...container.querySelectorAll('.entity-node text')];
  const hidden=labels.filter(x=>x.getAttribute('visibility')==='hidden');
  assert.ok(hidden.length>15 && hidden.length<38);
  assert.equal(container.querySelectorAll('.entity-node[tabindex="0"]').length,38);
  const node=hidden[0].parentNode;
  const datum=data.nodes.find(row=>node.getAttribute('aria-label').startsWith(row.name+','));
  assert.ok(datum);
  const reader = enableDialog(container);
  const enter = new window.Event('keydown', {cancelable:true});
  Object.defineProperty(enter,'key',{value:'Enter'});
  node.dispatchEvent(enter);
  assert.equal(reader.querySelector('h3').textContent,datum.name);
  assert.ok(reader.textContent.includes(datum.evidence[0].quote));
  node.dispatchEvent(new window.Event('pointerleave'));
  container.querySelectorAll('.entity-node')[1].dispatchEvent(new window.Event('pointerenter'));
  assert.equal(reader.open,true);
  assert.equal(reader.querySelector('h3').textContent,datum.name);
  reader.querySelector('.entity-reader-close').click();
  assert.equal(reader.open,false);
  cleanup();
});
