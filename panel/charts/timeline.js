import { d3, size, emptyState, createTooltip, evidenceHandlers } from './shared.js';

function eventDate(event) {
  if (event.precision === 'unknown') return null;
  const [year, month = 1, day = 1] = event.date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function render(container, data, options = {}) {
  if (!data.length) return emptyState(container, 'No dated or undated events to chart.');
  container.replaceChildren();
  const { width, height } = size(container, options, 300);
  const tooltip = createTooltip(container);
  const margin = { left: 35, right: 35, top: 30, bottom: 55 };
  const known = data.filter((event) => event.precision !== 'unknown');
  const dates = known.map(eventDate);
  let domain = d3.extent(dates);
  if (!domain[0]) domain = [new Date(Date.UTC(2000, 0, 1)), new Date(Date.UTC(2000, 0, 2))];
  if (+domain[0] === +domain[1]) domain = [new Date(+domain[0] - 86400000), new Date(+domain[1] + 86400000)];
  const baseX = d3.scaleTime().domain(domain).range([margin.left, width - margin.right]);
  const x = baseX.copy();
  const svg = d3.select(container).append('svg').attr('class', 'chart timeline-chart')
    .attr('viewBox', `0 0 ${width} ${height}`).attr('width', '100%').attr('height', height)
    .attr('role', 'img').attr('aria-label', 'Horizontal event timeline; drag the brush to zoom');
  const axisY = height - margin.bottom;
  svg.append('g').attr('class', 'time-axis').attr('transform', `translate(0,${axisY})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor(width / 130))));
  const eventGroups = svg.append('g').selectAll('g').data(data).join('g').attr('class', 'timeline-event');
  const circles = eventGroups.append('circle').attr('class', 'event').attr('r', 7)
    .attr('cx', (event) => event.precision === 'unknown' ? width - margin.right : x(eventDate(event)))
    .attr('cy', (_, index) => margin.top + (index % 4) * 38)
    .attr('fill', (event) => event.precision === 'unknown' ? '#999' : '#6baed6')
    .attr('tabindex', 0).attr('aria-label', (event) => `${event.date || 'Unknown date'}: ${event.description}`);
  eventGroups.append('text').attr('class', 'event-label')
    .attr('x', (event) => event.precision === 'unknown' ? width - margin.right : x(eventDate(event)))
    .attr('y', (_, index) => margin.top + (index % 4) * 38 - 12)
    .attr('text-anchor', 'middle').text((event) => event.description);
  evidenceHandlers(circles, tooltip, (event) => event.description, (event) => event.evidence,
    (event) => [`${event.date || 'Unknown date'} (${event.precision})`]);
  const position = (selection) => {
    selection.attr('cx', (event) => event.precision === 'unknown' ? width - margin.right : x(eventDate(event)));
    eventGroups.select('text').attr('x', (event) => event.precision === 'unknown' ? width - margin.right : x(eventDate(event)));
  };
  const brush = d3.brushX().extent([[margin.left, margin.top], [width - margin.right, axisY - 10]])
    .on('end', (event) => {
      if (!event.selection) { x.domain(baseX.domain()); }
      else {
        x.domain(event.selection.map(baseX.invert));
        svg.select('.time-axis').call(d3.axisBottom(x).ticks(Math.max(2, Math.floor(width / 130))));
      }
      position(circles);
      svg.select('.brush-layer').call(brush.move, null);
    });
  svg.append('g').attr('class', 'brush-layer').call(brush).lower();
  svg.append('text').attr('class', 'brush-hint').attr('x', margin.left).attr('y', height - 8)
    .text('Drag to zoom; click the brush background to reset. Undated events remain last.');
  return () => tooltip.destroy();
}
