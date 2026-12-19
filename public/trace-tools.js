import { accumulateCodexStats, defaultCodexStats } from './usage-stats.js';

export function retainedStats(events) {
  return events.reduce(accumulateCodexStats, defaultCodexStats());
}

const searchText = new WeakMap();

export function matchesTrace(event, query = '', category = 'all') {
  if (!event || typeof event !== 'object') return false;
  if (
    category === 'model'
      ? !String(event.type || '').startsWith('model.')
      : category !== 'all' && event.category !== category
  ) {
    return false;
  }
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  if (!searchText.has(event)) searchText.set(event, JSON.stringify(event).toLowerCase());
  const text = searchText.get(event);
  return terms.every((term) => text.includes(term));
}

export function buildTraceExport(
  events,
  { runId, stats, statsScope = 'all-captured-runs', capture, query = '', category = 'all', filtered = false } = {}
) {
  const selected = filtered ? events.filter((event) => matchesTrace(event, query, category)) : events.slice();
  return {
    format: 'codex-viewer-trace',
    version: 1,
    exported_at: new Date().toISOString(),
    runId,
    scope: filtered ? 'filtered' : 'all',
    filter: filtered ? { query, category } : null,
    // Filtering may remove a request boundary. Compute its totals before filtering.
    run_stats: stats,
    stats_scope: statsScope,
    capture: capture || null,
    retained_event_count: events.length,
    exported_event_count: selected.length,
    events: selected
  };
}

// Filter the light records first. Resolving large bodies must not change the
// selected set, mutate the timeline, or require one giant JSON string.
export async function traceBlob(trace, resolveBody) {
  const { events, ...metadata } = trace;
  const header = JSON.stringify(metadata, null, 2);
  const parts = [(header === '{}' ? '{' : header.slice(0, -2) + ',') + '\n  "events": ['];
  let bytes = 0;
  for (const [index, entry] of events.entries()) {
    const event = entry.deferred_body ? await resolveBody(entry) : entry;
    if (entry.deferred_body && (!event || event.deferred_body ||
        ['id', 'type', 'runId', 'timestamp'].some((key) => event[key] !== entry[key]))) {
      throw new Error('Capture changed; refresh before exporting.');
    }
    // Only LF is formatting here. Unicode line/paragraph separators can be raw JSON string data.
    const row = (index ? ',\n    ' : '\n    ') + JSON.stringify(event, null, 2).replaceAll('\n', '\n    ');
    const part = new Blob([row]);
    parts.push(part);
    bytes += part.size;
    if (bytes >= 1024 * 1024) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      bytes = 0;
    }
  }
  return new Blob([...parts, '\n  ]\n}'], { type: 'application/json' });
}
