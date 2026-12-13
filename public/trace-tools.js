const searchText = new WeakMap();

export function matchesTrace(event, query = '', category = 'all') {
  if (!event || typeof event !== 'object') return false;
  if (category === 'model' ? !String(event.type || '').startsWith('model.') : category !== 'all' && event.category !== category) {
    return false;
  }
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  if (!searchText.has(event)) searchText.set(event, JSON.stringify(event).toLowerCase());
  const text = searchText.get(event);
  return terms.every((term) => text.includes(term));
}

export function buildTraceExport(events, { runId, stats, capture, query = '', category = 'all', filtered = false } = {}) {
  const selected = filtered ? events.filter((event) => matchesTrace(event, query, category)) : events;
  return {
    format: 'codex-viewer-trace',
    version: 1,
    exported_at: new Date().toISOString(),
    runId,
    scope: filtered ? 'filtered' : 'all',
    filter: filtered ? { query, category } : null,
    // Kept for export compatibility; statistics now cover all captured runs, not just runId.
    run_stats: stats,
    stats_scope: 'all-captured-runs',
    capture: capture || null,
    retained_event_count: events.length,
    exported_event_count: selected.length,
    events: selected
  };
}
