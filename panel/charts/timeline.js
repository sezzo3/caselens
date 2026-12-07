import { d3, size, emptyState, createTooltip, evidenceHandlers, textElement, appendFindingEvidence } from './shared.js';

function eventDate(event) {
  if (event.precision === 'unknown') return null;
  const [year, month = 1, day = 1] = event.date.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

const LANES = 7;
const GAP = 31;
const ROW = 26;
let sequence = 0;

/** Greedy lanes keep each event on its real x-coordinate. Excess events get
 * a bounded overview marker; their original dates remain in the full list. */
export function packTimeline(points) {
  const stops = Array(LANES).fill(-Infinity);
  const markers = [];
  const clusters = [];
  for (const point of [...points].sort((a, b) => a.x - b.x || a.index - b.index)) {
    const lane = stops.findIndex(stop => point.x - stop >= GAP);
    if (lane !== -1) {
      stops[lane] = point.x;
      markers.push({ ...point, lane });
      continue;
    }
    const previous = clusters.at(-1);
    if (previous && point.x - previous.x < GAP) previous.points.push(point);
    else clusters.push({ x:point.x, points:[point] });
  }
  return { markers, clusters, rows:clusters.length ? LANES + 1 : Math.max(1, ...markers.map(point => point.lane + 1)) };
}

export function render(container, data, options = {}) {
  if (!data.length) return emptyState(container, 'No dated or undated events to chart.');
  container.replaceChildren();
  const document = container.ownerDocument;
  const list = textElement(document, 'ol', 'finding-list timeline-list', '');
  const items = [];
  for (const event of data) {
    const item = textElement(document, 'li', 'finding-card', '');
    const disclosure = textElement(document, 'details', 'timeline-disclosure', '');
    const summary = textElement(document, 'summary', '', '');
    const date = event.date ? `${items.length + 1}. ${event.date}${event.precision !== 'day' ? ` (${event.precision} only)` : ''}` : 'Date not stated';
    if (event.precision !== 'unknown') items.push({item,disclosure,summary});
    summary.append(textElement(document, 'span', 'finding-meta', date),
      textElement(document, 'span', 'finding-summary', event.description));
    disclosure.append(summary);
    if (event.evidence?.length) appendFindingEvidence(document, disclosure, event.evidence, options.sources);
    else disclosure.append(textElement(document, 'p', 'finding-meta', 'No saved source quote.'));
    item.append(disclosure);
    list.append(item);
  }
  const known = data.filter((event) => event.precision !== 'unknown');
  if (!known.length) { container.append(list); return () => {}; }
  const singleDate = new Set(known.map(event => +eventDate(event))).size === 1;
  const { width, height: minimumHeight } = size(container, options, singleDate ? 180 : 240);
  const tooltip = createTooltip(container);
  const margin = { left: 35, right: 35, top: 30, bottom: 50 };
  const dates = known.map(eventDate);
  let domain = d3.extent(dates);
  if (+domain[0] === +domain[1]) domain = [new Date(+domain[0] - 86400000), new Date(+domain[1] + 86400000)];
  const baseX = d3.scaleUtc().domain(domain).range([margin.left, width - margin.right]);
  const x = baseX.copy();
  const svg = d3.select(container).append('svg').attr('class', 'chart timeline-chart')
    .attr('width', '100%').attr('role', 'img').attr('aria-label',
      singleDate ? 'Timeline of events on the same date' : 'Horizontal event timeline; drag the brush to zoom');
  const prefix = `timeline-${++sequence}`;
  const defs = svg.append('defs');
  for (const [key, colors] of [
    ['orb', ['#f5ffff','#91e5f0','#3384bc','#143b62']],
    ['stack', ['#fff9d9','#f4cf86','#bc773b','#573719']],
  ]) {
    const gradient = defs.append('radialGradient').attr('id', `${prefix}-${key}`)
      .attr('cx', '32%').attr('cy', '22%').attr('r', '83%');
    ['0%', '30%', '74%', '100%'].forEach((offset, i) =>
      gradient.append('stop').attr('offset', offset).attr('stop-color', colors[i]));
  }
  const platform = svg.append('path').attr('class', 'timeline-platform')
    .attr('fill', '#214158').attr('opacity', .55).attr('pointer-events', 'none');
  const axis = svg.append('g').attr('class', 'time-axis').attr('pointer-events', 'none');
  const rail = singleDate ? null : svg.append('g').attr('class','brush-layer');
  const marks = svg.append('g').attr('class','timeline-marks');

  const y = (lane) => margin.top + lane * ROW;
  function drawAxis(axisY) {
    const ticks = d3.axisBottom(x).tickFormat(d3.utcFormat('%Y-%m-%d'));
    if (singleDate) ticks.tickValues(dates.slice(0, 1));
    else if (+x.domain()[1] - +x.domain()[0] <= 5 * 86400000) ticks.ticks(d3.utcDay);
    else ticks.ticks(Math.max(2, Math.floor(width / 120)));
    axis.attr('transform', `translate(0,${axisY})`).call(ticks);
  }

  function jumpTo(index) {
    const selected = items[index];
    if (!selected) return;
    selected.disclosure.open = true;
    selected.summary.focus?.({ preventScroll:true });
    selected.item.scrollIntoView?.({ block:'nearest' });
  }

  const brush = singleDate ? null : d3.brushX().on('end', (event) => {
    if (!event.sourceEvent || !event.selection) return;
    const [from,to] = event.selection.map(x.invert);
    if (+to <= +from) return;
    x.domain([from,to]);
    rail.call(brush.move, null);
    draw();
  });

  function draw() {
    tooltip.hide();
    const [from,to] = x.domain();
    const points = known.map((event,index) => ({event,index,date:dates[index],x:x(dates[index])}))
      .filter(point => point.date >= from && point.date <= to);
    const {markers,clusters,rows} = packTimeline(points);
    const height = Math.max(minimumHeight, y(rows-1) + margin.bottom + 24);
    const axisY = height - margin.bottom;
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('height', height);
    platform.attr('d', `M${margin.left} ${axisY} H${width-margin.right} l9 8 H${margin.left-9} Z`);
    drawAxis(axisY);
    if (brush) rail.call(brush.extent([[margin.left,8],[width-margin.right,axisY-3]]));
    marks.selectAll('*').remove();
    const groups = marks.selectAll('g.timeline-event').data(markers).join('g').attr('class','timeline-event')
      .attr('transform', point => `translate(${point.x},${y(point.lane)})`);
    groups.append('line').attr('y1', 8).attr('y2', point => axisY - y(point.lane))
      .attr('stroke','#579ab8').attr('stroke-opacity',.27).attr('pointer-events','none');
    groups.append('ellipse').attr('cy', 5).attr('rx', 9).attr('ry', 4)
      .attr('fill','#060d15').attr('opacity',.65).attr('pointer-events','none');
    const circles = groups.append('circle').attr('class','event').attr('r',8)
      .attr('fill', `url(#${prefix}-orb)`).attr('tabindex',0)
      .attr('aria-label', point => `${point.event.date}: ${point.event.description}`)
      .on('click', (_,point) => jumpTo(point.index));
    circles.attr('role','button').on('keydown', (event,point) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); jumpTo(point.index); }
    });
    groups.append('text').attr('class','event-label').attr('y',-11).attr('text-anchor','middle')
      .attr('aria-hidden','true').text(point => String(point.index+1));
    evidenceHandlers(circles, tooltip, ({event}) => event.description, ({event}) => event.evidence,
      ({event}) => [`${event.date} (${event.precision})`]);

    const excess = marks.selectAll('g.timeline-cluster').data(clusters).join('g').attr('class','timeline-cluster')
      .attr('transform', group => `translate(${group.x},${y(LANES)})`);
    // The line marks the range represented, rather than claiming all points share the first date.
    excess.append('line').attr('x2', group => group.points.at(-1).x - group.x)
      .attr('stroke','#e1b77e').attr('stroke-width',2).attr('pointer-events','none');
    const stack = excess.append('circle').attr('r',9).attr('fill', `url(#${prefix}-stack)`)
      .attr('stroke','#fff0c8').attr('tabindex',0).attr('role','button')
      .attr('aria-label', group => `${group.points.length} additional events, ${group.points[0].event.date} to ${group.points.at(-1).event.date}. Open full event list.`)
      .on('click', (_,group) => jumpTo(group.points[0].index))
      .on('keydown', (event,group) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); jumpTo(group.points[0].index); }
      });
    excess.append('text').attr('class','event-label').attr('y',-12).attr('text-anchor','middle')
      .attr('aria-hidden','true').text(group => `+${group.points.length}`);
    evidenceHandlers(stack, tooltip, group => `${group.points.length} additional events`,
      group => group.points[0].event.evidence,
      group => [`${group.points[0].event.date} to ${group.points.at(-1).event.date}`,
        'Open the event list for all dates and sources.']);
  }

  draw();
  if (brush) {
    const reset = textElement(document, 'button', 'reset-timeline', 'Reset zoom');
    reset.type = 'button';
    reset.addEventListener('click', () => { x.domain(baseX.domain()); draw(); });
    container.append(reset);
  }
  container.append(list);
  return () => tooltip.destroy();
}
