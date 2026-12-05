function descriptor(item) {
  if (item && typeof item.text === 'string') {
    return { text: item.text.replace(/\s+/g, ' ').trim(), x: item.x || 0, y: item.y || 0, width: item.width || 0, height: item.height || 0 };
  }
  const rect = item.getBoundingClientRect();
  return {
    text: (item.textContent || '').replace(/\s+/g, ' ').trim(),
    x: rect.x, y: rect.y, width: rect.width, height: rect.height,
  };
}

/** First/last ten descriptors detect progress even when a virtualized item count is flat. */
export function sampleItems(items) {
  const list = Array.from(items || []);
  const selected = list.length <= 20 ? list : [...list.slice(0, 10), ...list.slice(-10)];
  return selected.map(descriptor);
}

export function captureScrollPositions(windowObject, ancestors = []) {
  return {
    window: { x: windowObject.scrollX, y: windowObject.scrollY },
    ancestors: Array.from(ancestors).map((element) => ({ element, left: element.scrollLeft, top: element.scrollTop })),
  };
}

export function restoreScrollPositions(windowObject, saved) {
  if (!saved) return;
  windowObject.scrollTo(saved.window.x, saved.window.y);
  for (const item of saved.ancestors) {
    item.element.scrollLeft = item.left;
    item.element.scrollTop = item.top;
  }
}

/** User-started capture only: native scrolling, no synthetic events, clicks or DOM edits. */
export function scrollToLastItem(items, windowObject) {
  const list = Array.from(items || []);
  const last = list.at(-1);
  if (last?.scrollIntoView) last.scrollIntoView({ block: 'end' });
  else windowObject.scrollTo({ top: windowObject.document?.documentElement?.scrollHeight || 0, behavior: 'auto' });
}

export default scrollToLastItem;
