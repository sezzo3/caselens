import { d3, size, emptyState, createTooltip, evidenceHandlers, textElement, appendFindingEvidence } from './shared.js';

function eventDate(event) {
  if (event.precision === 'unknown') return null;
  const [year, month = 1, day = 1] = event.date.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

export function render(container, data, options = {}) {
  if (!data.length) return emptyState(container, 'No dated or undated events to chart.');
  container.replaceChildren();
  const document = container.ownerDocument;
  const list = textElement(document, 'ol', 'finding-list timeline-list', '');
  let datedIndex = 0;
  for (const event of data) {
    const item = textElement(document, 'li', 'finding-card', '');
    const date = event.date ? `${++datedIndex}. ${event.date}${event.precision !== 'day' ? ` (${event.precision} only)` : ''}` : 'Date not stated';
    item.append(textElement(document, 'p', 'finding-meta', date),
      textElement(document, 'p', 'finding-summary', event.description));
    appendFindingEvidence(document, item, event.evidence, options.sources);
    list.append(item);
  }
  container.append(list);
  const known = data.filter((event) => event.precision !== 'unknown');
  if (!known.length) return () => {};
  const singleDate = new Set(known.map(event => +eventDate(event))).size === 1;
  const { width, height } = size(container, options, singleDate ? 180 : 240);
  const tooltip = createTooltip(container);
  const margin = { left: 35, right: 35, top: 30, bottom: 55 };
  const dates = known.map(eventDate);
  let domain = d3.extent(dates);
  if (+domain[0] === +domain[1]) domain = [new Date(+domain[0] - 86400000), new Date(+domain[1] + 86400000)];
  const baseX = d3.scaleUtc().domain(domain).range([margin.left, width - margin.right]);
  const x = baseX.copy();
  const svg = d3.select(container).append('svg').attr('class', 'chart timeline-chart')
    .attr('viewBox', `0 0 ${width} ${height}`).attr('width', '100%').attr('height', height)
    .attr('role', 'img').attr('aria-label', 'Horizontal event timeline; drag the brush to zoom');
  const axisY = height - margin.bottom;
  const axis = svg.append('g').attr('class', 'time-axis').attr('transform', `translate(0,${axisY})`);
  function drawAxis() {
    const ticks = d3.axisBottom(x).tickFormat(d3.utcFormat('%Y-%m-%d'));
    if (singleDate) ticks.tickValues(dates.slice(0, 1));
    else if (+x.domain()[1] - +x.domain()[0] <= 5 * 86400000) ticks.ticks(d3.utcDay);
    else ticks.ticks(Math.max(2, Math.floor(width / 120)));
    axis.call(ticks);
  }
  drawAxis();
  const eventGroups = svg.append('g').selectAll('g').data(known).join('g').attr('class', 'timeline-event');
  const circles = eventGroups.append('circle').attr('class', 'event').attr('r', 7)
    .attr('cx', (event) => x(eventDate(event)))
    .attr('cy', (_, index) => margin.top + (index % 4) * 22)
    .attr('fill', '#6baed6')
    .attr('tabindex', 0).attr('aria-label', (event) => `${event.date || 'Unknown date'}: ${event.description}`);
  eventGroups.append('text').attr('class', 'event-label')
    .attr('x', (event) => x(eventDate(event)))
    .attr('y', (_, index) => margin.top + (index % 4) * 22 - 12)
    .attr('text-anchor', 'middle').text((_, index) => String(index + 1));
  evidenceHandlers(circles, tooltip, (event) => event.description, (event) => event.evidence,
    (event) => [`${event.date || 'Unknown date'} (${event.precision})`]);
  const position = (selection) => {
    selection.attr('cx', (event) => x(eventDate(event)));
    eventGroups.select('text').attr('x', (event) => x(eventDate(event)));
  };
  if (singleDate) return () => tooltip.destroy();
  const brush = d3.brushX().extent([[margin.left, margin.top], [width - margin.right, axisY - 10]])
    .on('end', (event) => {
      if (!event.sourceEvent || !event.selection) return;
      x.domain(event.selection.map(x.invert));
      drawAxis();
      position(circles);
      eventGroups.attr('visibility', item => {
        const date = eventDate(item);
        const [from, to] = x.domain();
        return date < from || date > to ? 'hidden' : 'visible';
      });
      svg.select('.brush-layer').call(brush.move, null);
    });
  svg.append('g').attr('class', 'brush-layer').call(brush).lower();
  const reset = textElement(document, 'button', 'reset-timeline', 'Reset zoom');
  reset.type = 'button';
  reset.addEventListener('click', () => {
    x.domain(baseX.domain());
    position(circles);
    eventGroups.attr('visibility', null);
    drawAxis();
  });
  container.append(reset);
  return () => tooltip.destroy();
}
