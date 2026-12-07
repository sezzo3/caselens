import { d3, size, emptyState, createTooltip, evidenceHandlers } from './shared.js';

const TYPE_COLOURS = ['#6baed6', '#fd8d3c', '#74c476', '#9e9ac8', '#dada8b', '#fb6a4a', '#bdbdbd'];
const nodeRadius = (datum) => Math.min(20, 8 + Math.sqrt(Math.max(0, Number(datum.mentions) || 0)) * 4);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function fit(nodes, width, height, horizontalInset, verticalInset) {
  const [minX, maxX] = d3.extent(nodes, n => n.x);
  const [minY, maxY] = d3.extent(nodes, n => n.y);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const scale = Math.min(1,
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

export function render(container, data, options = {}) {
  if (!data.nodes.length) return emptyState(container);
  container.replaceChildren();
  const { width, height } = size(container, options);
  const tooltip = createTooltip(container);
  const nodes = data.nodes.map((node) => ({ ...node }));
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
  fit(nodes, width, height, Math.max(maxRadius, maxLabelWidth / 2) + 10, maxRadius + 25);

  const svg = d3.select(container).append('svg')
    .attr('class', 'chart entity-graph node-layer')
    .attr('viewBox', `0 0 ${width} ${height}`)
    .attr('width', '100%').attr('height', height)
    .attr('role', 'img').attr('aria-label', 'Entity relationship graph');
  const link = svg.append('g').attr('class', 'link-layer').selectAll('line').data(links).join('line')
    .attr('class', (datum) => `relation relation-${datum.kind}`)
    .attr('stroke', '#8291a3').attr('stroke-width', (datum) => 1 + datum.confidence * 3)
    .attr('x1', (datum) => datum.source.x).attr('y1', (datum) => datum.source.y)
    .attr('x2', (datum) => datum.target.x).attr('y2', (datum) => datum.target.y)
    .attr('tabindex', 0).attr('aria-label', (datum) => datum.label);
  evidenceHandlers(link, tooltip, (datum) => datum.label, (datum) => datum.evidence,
    (datum) => [`${datum.kind}; confidence ${Math.round(datum.confidence * 100)}%`]);
  const node = svg.append('g').selectAll('g').data(nodes).join('g')
    .attr('class', 'entity-node').attr('tabindex', 0)
    .attr('transform', (datum) => `translate(${datum.x},${datum.y})`)
    .attr('aria-label', (datum) => `${datum.name}, ${datum.type}, ${datum.mentions} mentions`);
  node.append('circle').attr('r', nodeRadius).attr('fill', (datum) => colour(datum.type));
  node.append('text').attr('text-anchor', 'middle').attr('y', (datum) => nodeRadius(datum) + 13)
    .text((datum) => datum.name)
    .each(function shorten(datum) { fitLabel(this, datum.name, maxLabelWidth); });
  evidenceHandlers(node, tooltip, (datum) => datum.name, (datum) => datum.evidence,
    (datum) => [`${datum.type}; ${datum.mentions} mentions; confidence ${Math.round(datum.confidence * 100)}%`]);
  return () => tooltip.destroy();
}
