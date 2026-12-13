import test from 'node:test';
import assert from 'node:assert/strict';
import { retainCaptureEvent, isContextEvidence } from '../public/capture-retention.js';

test('stream floods never evict the request, tool result, output or completion evidence', () => {
  const evidence = [
    { id: 'wire', type: 'network.ws.frame', body_json: { type: 'response.create' } },
    { id: 'request', type: 'model.request' },
    { id: 'call', type: 'model.tool_call' },
    { id: 'done', type: 'model.response.completed' },
    { id: 'http', type: 'network.response' },
    { id: 'future-protocol', type: 'network.ws.frame', body_json: { type: 'response.future_control' } },
    { id: 'opaque', type: 'network.ws.frame', body_truncated: true },
  ];
  const events = [];
  for (const event of evidence) retainCaptureEvent(events, event, 12);
  for (let i = 0; i < 4000; i++) {
    const removed = retainCaptureEvent(events, { id: `delta-${i}`, type: 'model.response.delta' }, 12);
    assert.ok(removed.every((event) => !isContextEvidence(event)));
  }
  assert.equal(events.length, 12);
  assert.deepEqual(events.filter(isContextEvidence), evidence);
});

test('long sessions exceed the soft cap instead of losing context', () => {
  const events = [];
  for (let i = 0; i < 50; i++) assert.deepEqual(retainCaptureEvent(events, { id: `${i}`, type: 'model.request' }, 10), []);
  assert.equal(events.length, 50);
  assert.equal(retainCaptureEvent(events, { id: 'delta', type: 'model.response.delta' }, 10)[0].id, 'delta');
  assert.equal(events.length, 50);
});
