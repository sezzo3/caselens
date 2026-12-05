import { d3, size, emptyState, createTooltip, evidenceHandlers } from './shared.js';

const TYPE_COLOURS = ['#6baed6', '#fd8d3c', '#74c476', '#9e9ac8', '#dada8b', '#fb6a4a', '#bdbdbd'];

export function render(container, data, options = {}) {
  if (!data.nodes.length) return emptyState(container);
  container.replaceChildren();
  const { width, height } = size(container, options);
  const tooltip = createTooltip(container);
  const nodes = data.nodes.map((node) => ({ ...node }));
  const links = data.links.map((link) => ({ ...link }));
  const colour = d3.scaleOrdinal().domain(nodes.map((node) => node.type)).range(TYPE_COLOURS);
  const svg = d3.select(container).append('svg')
    .attr('class', 'chart entity-graph node-layer')
    .attr('viewBox', `0 0 ${width} ${height}`)
    .attr('width', '100%').attr('height', height)
    .attr('role', 'img').attr('aria-label', 'Entity relationship graph');
  const link = svg.append('g').attr('class', 'link-layer').selectAll('line').data(links).join('line')
    .attr('class', (datum) => `relation relation-${datum.kind}`)
    .attr('stroke', '#8291a3').attr('stroke-width', (datum) => 1 + datum.confidence * 3)
    .attr('tabindex', 0).attr('aria-label', (datum) => datum.label);
  evidenceHandlers(link, tooltip, (datum) => datum.label, (datum) => datum.evidence,
    (datum) => [`${datum.kind}; confidence ${Math.round(datum.confidence * 100)}%`]);
  const node = svg.append('g').selectAll('g').data(nodes).join('g')
    .attr('class', 'entity-node').attr('tabindex', 0)
    .attr('aria-label', (datum) => `${datum.name}, ${datum.type}, ${datum.mentions} mentions`);
  node.append('circle')
    .attr('r', (datum) => 8 + Math.sqrt(datum.mentions) * 4)
    .attr('fill', (datum) => colour(datum.type));
  node.append('text').attr('x', 14).attr('y', 4).text((datum) => datum.name);
  evidenceHandlers(node, tooltip, (datum) => datum.name, (datum) => datum.evidence,
    (datum) => [`${datum.type}; ${datum.mentions} mentions; confidence ${Math.round(datum.confidence * 100)}%`]);
  const simulation = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id((datum) => datum.id).distance(85))
    .force('charge', d3.forceManyBody().strength(-240))
    .force('center', d3.forceCenter(width / 2, height / 2))
    .force('collide', d3.forceCollide().radius((datum) => 24 + Math.sqrt(datum.mentions) * 4))
    .on('tick', () => {
      link.attr('x1', (datum) => datum.source.x).attr('y1', (datum) => datum.source.y)
        .attr('x2', (datum) => datum.target.x).attr('y2', (datum) => datum.target.y);
      node.attr('transform', (datum) => `translate(${datum.x},${datum.y})`);
    });
  return () => { simulation.stop(); tooltip.destroy(); };
}
