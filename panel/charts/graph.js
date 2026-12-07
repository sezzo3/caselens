import { d3, size, emptyState, textElement, appendFindingEvidence } from './shared.js';

const TYPE_COLOURS = ['#6baed6', '#fd8d3c', '#74c476', '#9e9ac8', '#dada8b', '#fb6a4a', '#bdbdbd'];
const nodeRadius = (datum) => Math.min(20, 8 + Math.sqrt(Math.max(0, Number(datum.mentions) || 0)) * 4);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function fit(nodes, width, height, horizontalInset, verticalInset) {
  const [minX, maxX] = d3.extent(nodes, n => n.x);
  const [minY, maxY] = d3.extent(nodes, n => n.y);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const scale = Math.min(1.24,
    (width - 2 * horizontalInset) / Math.max(1, maxX - minX),
    (height - 2 * verticalInset) / Math.max(1, maxY - minY));
  for (const node of nodes) {
    node.x = clamp(width / 2 + (node.x - midX) * scale, horizontalInset, width - horizontalInset);
    node.y = clamp(height / 2 + (node.y - midY) * scale, verticalInset, height - verticalInset);
  }
}

function fitLabel(element, name, maxWidth) {
  const chars = Array.from(name);
  const measure = () => {
    const measured = element.getComputedTextLength?.();
    return measured > 0 ? measured : Array.from(element.textContent).length * 10;
  };
  // Bound work before measuring long model-generated names.
  if (chars.length > 32) element.textContent = chars.slice(0, 32).join('') + '…';
  if (measure() <= maxWidth) return;
  let n = Math.min(chars.length, 32);
  while (n > 0 && measure() > maxWidth) {
    n--;
    element.textContent = chars.slice(0, n).join('') + '…';
  }
}

let nextSceneId = 0;

function depthFor(id) {
  let n = 2166136261;
  for (const char of String(id)) n = Math.imul(n ^ char.codePointAt(0), 16777619);
  return (n >>> 0) % 101 / 100;
}

function gradient(defs, id, fill, stops) {
  const g = defs.append('radialGradient').attr('id', id)
    .attr('cx', fill.cx).attr('cy', fill.cy).attr('r', fill.r)
    .attr('fx', fill.fx || fill.cx).attr('fy', fill.fy || fill.cy);
  for (const [offset, colour, opacity] of stops) {
    g.append('stop').attr('offset', offset).attr('stop-color', colour).attr('stop-opacity', opacity);
  }
}

function paintStage(svg, defs, id, width, height) {
  gradient(defs, id + '-light', {cx:'48%',cy:'48%',r:'67%'},
    [['0%','#17354d',1],['59%','#101d2d',1],['100%','#0c1522',1]]);
  svg.append('rect').attr('width', width).attr('height', height).attr('fill', '#101d2d')
    .style('fill', `url(#${id}-light)`).attr('aria-hidden', 'true');
  const plane = svg.append('g').attr('class','graph-depth-plane').attr('aria-hidden','true')
    .attr('fill','none').attr('stroke','#7abdcf').attr('stroke-opacity',0.11).attr('pointer-events','none');
  const horizon = height * 0.57;
  for (let i = -4; i <= 4; i += 1) {
    plane.append('line').attr('x1', width/2 + i * width * .024).attr('y1', horizon)
      .attr('x2', width/2 + i * width * .19).attr('y2', height);
  }
  for (const t of [.05,.13,.24,.41,.66,.98]) {
    const reach = 0.10 + t * 0.76;
    plane.append('line').attr('x1',width*(.5-reach)).attr('x2',width*(.5+reach))
      .attr('y1',horizon+(height-horizon)*t).attr('y2',horizon+(height-horizon)*t);
  }
}

const overlaps = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

// Try several clear positions near each sphere, then keep only the labels that
// fit. Activating a node opens its full name and saved evidence.
function placeLabels(labels, nodes, width, height) {
  const ranked = [];
  labels.each(function collect(datum) { ranked.push({element:this, datum}); });
  const occupied = nodes.map(n => {
    const r = nodeRadius(n) + 3;
    return {left:n.x-r, right:n.x+r, top:n.y-r, bottom:n.y+r};
  });
  let hidden = 0;
  ranked.sort((a,b) => (b.datum.mentions || 0) - (a.datum.mentions || 0));
  for (const {element,datum:n} of ranked) {
    const r = nodeRadius(n);
    const labelWidth = (element.getComputedTextLength?.() || Array.from(element.textContent).length * 6) + 8;
    const choices = [
      [0,r+14,'middle'], [0,-r-7,'middle'],
      [r+7,4,'start'], [-r-7,4,'end'],
    ];
    const place = choices.find(([x,y,anchor]) => {
      const left = n.x + x - (anchor === 'middle' ? labelWidth/2 : anchor === 'end' ? labelWidth : 0);
      const box = {left,right:left+labelWidth,top:n.y+y-11,bottom:n.y+y+4};
      if (box.left < 4 || box.right > width-4 || box.top < 3 || box.bottom > height-3
          || occupied.some(other=>overlaps(box,other))) return false;
      occupied.push(box);
      return true;
    });
    if (!place) {
      element.setAttribute('visibility','hidden');
      hidden += 1;
    } else {
      const [x,y,anchor] = place;
      element.setAttribute('x', x);
      element.setAttribute('y', y);
      element.setAttribute('text-anchor', anchor);
    }
  }
  return hidden;
}

export function render(container, data, options = {}) {
  if (!data.nodes.length) return emptyState(container);
  container.replaceChildren();
  const defaultHeight = Math.min(600, 320 + Math.max(0, data.nodes.length - 12) * 4);
  const { width, height } = size(container, options, defaultHeight);
  const document = container.ownerDocument;
  const reader = textElement(document, 'dialog', 'entity-reader', '');
  const heading = textElement(document, 'h3', '', '');
  heading.id = 'entity-reader-title';
  reader.setAttribute('aria-labelledby', heading.id);
  const header = textElement(document, 'div', 'entity-reader-header', '');
  const close = textElement(document, 'button', 'entity-reader-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close evidence');
  close.setAttribute('autofocus', '');
  close.addEventListener('click', () => reader.close());
  header.append(heading, close);
  const body = textElement(document, 'div', 'entity-reader-body', '');
  body.setAttribute('role', 'region');
  body.setAttribute('aria-label', 'Saved evidence');
  body.tabIndex = 0;
  reader.append(header, body);
  function bindReader(selection, title, summary) {
    function show(datum) {
      if (reader.open) return;
      heading.textContent = title(datum);
      body.replaceChildren(textElement(document, 'p', 'finding-meta', summary(datum)));
      if (datum.evidence?.length) appendFindingEvidence(document, body, datum.evidence, options.sources);
      else body.append(textElement(document, 'p', '', 'No evidence quote available.'));
      reader.showModal();
      body.scrollTop = 0;
    }
    selection.attr('role', 'button').attr('aria-haspopup', 'dialog')
      .on('click', (_event, datum) => show(datum))
      .on('keydown', (event, datum) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        if (!event.repeat) show(datum);
      });
  }
  const nodes = data.nodes.map((node) => ({ ...node, depth: depthFor(node.id) }));
  const links = data.links.map((link) => ({ ...link }));
  const maxLabelWidth = Math.min(148, Math.floor(width * 0.36));
  const maxRadius = d3.max(nodes, nodeRadius);
  const colour = d3.scaleOrdinal().domain(nodes.map((node) => node.type)).range(TYPE_COLOURS);
  const simulation = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id((datum) => datum.id).distance(86))
    .force('charge', d3.forceManyBody().strength(-155))
    .force('x', d3.forceX(width / 2).strength(0.055))
    .force('y', d3.forceY(height / 2).strength(0.07))
    .force('collide', d3.forceCollide().radius((datum) => nodeRadius(datum) + 19))
    .stop();
  simulation.tick(nodes.length > 100 ? 84 : 130);
  // Tilt the frozen layout just enough to create a sense of depth. Placement
  // is deterministic and carries no meaning about evidence or confidence.
  for (const node of nodes) {
    const perspective = .88 + .24 * node.depth;
    node.x = width / 2 + (node.x-width/2) * perspective;
    node.y = height / 2 + (node.y-height/2) * .80 * perspective - (node.depth-.5)*25;
  }
  fit(nodes, width, height, Math.max(maxRadius, maxLabelWidth / 2) + 10, maxRadius + 25);

  const svg = d3.select(container).append('svg')
    .attr('class', 'chart entity-graph node-layer')
    .attr('viewBox', `0 0 ${width} ${height}`)
    .attr('width', '100%').attr('height', height)
    .attr('role', 'group').attr('aria-label', 'Entity relationship graph');
  const sceneId = `entity-scene-${++nextSceneId}`;
  const defs = svg.append('defs');
  paintStage(svg,defs,sceneId,width,height);
  const fillByType = new Map();
  for (const type of new Set(nodes.map(n=>n.type))) {
    const id = `${sceneId}-sphere-${fillByType.size}`;
    fillByType.set(type,id);
    gradient(defs,id,{cx:'39%',cy:'33%',r:'70%',fx:'29%',fy:'24%'},
      [['0%','#f3fdff',1],['22%',colour(type),1],['55%',colour(type),1],['100%','#0c172f',1]]);
  }
  svg.append('g').attr('aria-hidden','true').attr('pointer-events','none')
    .selectAll('ellipse').data(nodes).join('ellipse')
    .attr('cx', n=>n.x+nodeRadius(n)*.42).attr('cy', n=>n.y+nodeRadius(n)*.83)
    .attr('rx', n=>nodeRadius(n)*1.24).attr('ry', n=>nodeRadius(n)*.42)
    .attr('fill','#040910').attr('opacity',n=>.37+n.depth*.20);
  // Dark undersides give the links thickness while the bright strokes retain
  // the original confidence width and the original evidence interactions.
  svg.append('g').attr('aria-hidden','true').attr('pointer-events','none')
    .selectAll('line').data(links).join('line')
    .attr('x1', d=>d.source.x).attr('y1', d=>d.source.y+2)
    .attr('x2', d=>d.target.x).attr('y2', d=>d.target.y+2)
    .attr('stroke','#080e18').attr('stroke-opacity',.8)
    .attr('stroke-width', d=>2.5+d.confidence*3).attr('stroke-linecap','round');

  const link = svg.append('g').attr('class', 'link-layer').selectAll('line').data(links).join('line')
    .attr('class', (datum) => `relation relation-${datum.kind}`)
    .attr('stroke', '#a5ccdf').attr('stroke-opacity', d => .45 + .35 * ((d.source.depth + d.target.depth) / 2))
    .attr('stroke-linecap','round').attr('stroke-width', (datum) => 1 + datum.confidence * 3)
    .attr('x1', (datum) => datum.source.x).attr('y1', (datum) => datum.source.y)
    .attr('x2', (datum) => datum.target.x).attr('y2', (datum) => datum.target.y)
    .attr('tabindex', 0).attr('aria-label', (datum) => datum.label);
  bindReader(link, datum => datum.label,
    datum => `${datum.kind}; confidence ${Math.round(datum.confidence * 100)}%`);
  const node = svg.append('g').selectAll('g').data(nodes).join('g')
    .attr('class', 'entity-node').attr('tabindex', 0)
    .attr('transform', (datum) => `translate(${datum.x},${datum.y})`)
    .attr('aria-label', (datum) => `${datum.name}, ${datum.type}, ${datum.mentions} mentions`);
  node.append('circle').attr('r',nodeRadius).attr('fill', d=>colour(d.type))
    .style('fill',d=>`url(#${fillByType.get(d.type)})`)
    .style('stroke','#dbf7ff').style('stroke-opacity',.59).style('stroke-width','.8px');

  const labels = node.append('text').attr('aria-hidden','true').attr('text-anchor', 'middle').attr('y', (datum) => nodeRadius(datum) + 13)
    .text((datum) => datum.name)
    .each(function shorten(datum) { fitLabel(this, datum.name, maxLabelWidth); });
  const hidden = placeLabels(labels,nodes,width,height);
  if (hidden) {
    svg.append('text').attr('x',width/2).attr('y',height-7).attr('text-anchor','middle')
      .attr('fill','#a9bfce').attr('font-size',10).attr('pointer-events','none')
      .text('Click a bubble to read its evidence');
  }
  bindReader(node, datum => datum.name,
    datum => `${datum.type}; ${datum.mentions} mentions; confidence ${Math.round(datum.confidence * 100)}%`);
  container.append(reader);
  return () => {
    if (reader.open) reader.close();
    reader.remove();
  };
}
