import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesTrace, buildTraceExport } from '../public/trace-tools.js';

const events = [
  { id: '1', type: 'model.request', category: 'request', payload: { input: 'Fix websocket', call_id: 'CALL_123' } },
  { id: '2', type: 'network.ws.frame', category: 'network', body_json: { type: 'response.delta', text: 'hello' } }
];

test('trace search combines case-insensitive nested text and category filters', () => {
  assert.equal(matchesTrace(events[0], 'fix call_123', 'model'), true);
  assert.equal(matchesTrace(events[0], 'fix missing'), false);
  assert.equal(matchesTrace(events[0], 'fix', 'network'), false);
  assert.equal(matchesTrace(events[1], 'HELLO', 'network'), true);
  assert.equal(matchesTrace(events[0], '   '), true);
});

test('trace export includes raw frames and distinguishes run stats from filtered counts', () => {
  const stats = { event_count: 100 };
  const full = buildTraceExport(events, { runId: 7, stats, query: 'absent' });
  assert.deepEqual(full.events, events);
  assert.equal(full.scope, 'all');
  const filtered = buildTraceExport(events, { runId: 7, stats, filtered: true, query: 'hello', category: 'network' });
  assert.deepEqual(filtered.events, [events[1]]);
  assert.equal(filtered.exported_event_count, 1);
  assert.equal(filtered.retained_event_count, 2);
  assert.equal(filtered.run_stats.event_count, 100);
  assert.equal(events.length, 2);
});
