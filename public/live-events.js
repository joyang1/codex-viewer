const timelines = new WeakMap();
const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
  for (const { target } of entries) timelines.get(target.firstElementChild)?.paint();
});

// Retain only a viewport of cards for long raw-event timelines.
export function virtualEvents(list, events, createRow, selectedId, follow) {
  const height = 104,
    overscan = 5;
  const previous = timelines.get(list.firstElementChild);
  const selected = events.findIndex((e) => e.id === selectedId);
  let top = list.scrollTop;
  const pinned = !follow && selected >= 0 && list.dataset.selection !== selectedId;
  const atEnd = !list.clientHeight || top + list.clientHeight >= list.scrollHeight - 60;
  // Only carry a scroll anchor across a live append, not a new scope or an
  // explicit re-enable of Follow. The retention limit may evict earlier rows.
  const tail = previous?.events.at(-1)?.id;
  const continued = tail != null && tail !== events.at(-1)?.id && events.some(e => e.id === tail);
  if (pinned) top = selected * height;
  else if (follow && (atEnd || !continued || !previous.follow)) top = events.length * height;
  else if (continued) {
    const index = Math.floor(top / height);
    const anchor = previous.events[index]?.id;
    const next = events.findIndex(e => e.id === anchor);
    top = next < 0 ? 0 : top + (next - index) * height;
  }
  const layer = document.createElement('li');
  layer.style.height = events.length * height + 'px';
  layer.className = 'event-viewport';
  const rows = document.createElement('ul');
  layer.append(rows);
  list.replaceChildren(layer);
  list.scrollTop = top;
  list.dataset.selection = selectedId || '';
  let first = -1,
    last = -1;
  function paint() {
    const start = Math.max(0, Math.floor(list.scrollTop / height) - overscan);
    const end = Math.min(events.length, Math.ceil((list.scrollTop + (list.clientHeight || 800)) / height) + overscan);
    if (first === start && last === end) return;
    first = start;
    last = end;
    rows.style.transform = 'translateY(' + start * height + 'px)';
    rows.replaceChildren(...events.slice(start, end).map(createRow));
  }
  timelines.set(layer, { events, follow, paint });
  resize?.observe(list);
  list.onscroll = paint;
  paint();
}

export function latestFailure(events) {
  const boundary = events.findLast(e =>
    ['session.request', 'session.start_failed', 'turn.started', 'model.request'].includes(e.type)
  );
  // Validation can fail before a run ID exists. Do not attach it to the previous run.
  if (boundary?.type === 'session.start_failed') return boundary;
  // The retained window may begin after the request that started this run.
  const run = boundary?.runId ?? events.findLast(e =>
    e.runId != null && ['session.failed', 'session.completed', 'session.stopped', 'session.interrupted', 'turn.failed', 'turn.completed'].includes(e.type)
  )?.runId;
  let failure = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (run != null && e.runId !== run) continue;
    // Teardown can still emit socket, model or process failures after the run ends.
    if (['session.completed', 'session.stopped', 'session.interrupted'].includes(e.type)) return null;
    if (e === boundary || e.type === 'turn.completed' || e.type === 'model.response.completed') return failure;
    if (e.category === 'error' || ['session.failed', 'turn.failed', 'model.response.error', 'network.error', 'network.ws.error'].includes(e.type))
      failure ??= e;
  }
  return failure;
}

export function compactDiagnostic(message) {
  const lines = String(message || '')
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const unique = [...new Set(lines)];
  return { summary: (unique.at(-1) || '').slice(0, 160), detail: unique.join('\n') };
}

export function createFrameBatch(render) {
  let timer,
    batch = [];
  function flush() {
    if (timer) cancelAnimationFrame(timer);
    timer = null;
    if (batch.length) {
      const pending = batch;
      batch = [];
      render(pending);
    }
  }
  return {
    flush,
    enqueue(msg) {
      batch.push(msg);
      if (batch.length >= 256) flush();
      else if (!timer) timer = requestAnimationFrame(flush);
    },
    reset() {
      if (timer) cancelAnimationFrame(timer);
      timer = null;
      batch = [];
    }
  };
}
