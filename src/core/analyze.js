import { normalizeRecord } from './normalize.js';
import { uniq } from './utils.js';

function toMs(iso) {
  if (!iso) {
    return null;
  }
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function summarizeByCategory(events) {
  const counts = {};
  for (const event of events) {
    counts[event.category] = (counts[event.category] || 0) + 1;
  }
  return counts;
}

function summarizeTokens(events) {
  return events.reduce(
    (acc, event) => {
      acc.input += event.tokens.input || 0;
      acc.output += event.tokens.output || 0;
      acc.total += event.tokens.total || 0;
      acc.context += event.tokens.context || 0;
      return acc;
    },
    { input: 0, output: 0, total: 0, context: 0 }
  );
}

function tokenTimeline(events) {
  return events
    .filter((event) => event.tokens.total > 0)
    .map((event) => ({
      id: event.id,
      timestamp: event.timestamp,
      total: event.tokens.total,
      input: event.tokens.input,
      output: event.tokens.output,
      category: event.category
    }));
}

function collectInsights(events) {
  const models = uniq(events.map((event) => event.model));
  const tools = uniq(events.map((event) => event.toolName));
  const skills = uniq(events.map((event) => event.skillName));

  return { models, tools, skills };
}

function detectRange(events) {
  const withTime = events
    .map((event) => ({ event, ms: toMs(event.timestamp) }))
    .filter((item) => item.ms != null)
    .sort((a, b) => a.ms - b.ms);

  if (!withTime.length) {
    return {
      first: null,
      last: null,
      durationMs: null
    };
  }

  const first = withTime[0].event.timestamp;
  const last = withTime[withTime.length - 1].event.timestamp;

  return {
    first,
    last,
    durationMs: withTime[withTime.length - 1].ms - withTime[0].ms
  };
}

export function analyzeRecords(records) {
  const events = records.map((record, index) => normalizeRecord(record, index + 1));
  const categoryCounts = summarizeByCategory(events);
  const tokens = summarizeTokens(events);
  const insights = collectInsights(events);
  const range = detectRange(events);

  const summary = {
    totalEvents: events.length,
    categoryCounts,
    parseErrors: categoryCounts.parse_error || 0,
    tokens,
    insights,
    range,
    tokenTimeline: tokenTimeline(events)
  };

  return {
    summary,
    events
  };
}

export function filterEvents(events, query = {}) {
  const category = query.category ? String(query.category).trim() : null;
  const text = query.q ? String(query.q).trim().toLowerCase() : null;
  const limit = Number.parseInt(query.limit, 10);
  const offset = Number.parseInt(query.offset, 10);

  const normalizedLimit = Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 1000) : 200;
  const normalizedOffset = Number.isFinite(offset) ? Math.max(offset, 0) : 0;

  let filtered = events;

  if (category && category !== 'all') {
    filtered = filtered.filter((event) => event.category === category || event.tags.includes(category));
  }

  if (text) {
    filtered = filtered.filter((event) => {
      const haystack = `${event.title} ${event.model || ''} ${event.toolName || ''} ${event.skillName || ''}`.toLowerCase();
      if (haystack.includes(text)) {
        return true;
      }
      return JSON.stringify(event.raw).toLowerCase().includes(text);
    });
  }

  return {
    total: filtered.length,
    offset: normalizedOffset,
    limit: normalizedLimit,
    items: filtered.slice(normalizedOffset, normalizedOffset + normalizedLimit)
  };
}
