import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationTraceEvents } from '../public/conversation-trace.js';

const a = '01234567-89ab-cdef-0123-456789abcdef';
const b = '11234567-89ab-cdef-0123-456789abcdef';
const req = (id, runId, thread, socket = id) => ({ id, runId, type: 'model.request', payload: { transport_request_id: socket, request_body: { client_metadata: { thread_id: thread } } } });
const ids = events => events.map(event => event.id);

test('new conversations stay empty without deleting retained events', () => {
  const events = [req('a', 1, a), req('b', 2, b)];
  assert.deepEqual(conversationTraceEvents(events, { viewer_session_id: 'new', turns: [] }), []);
  assert.equal(events.length, 2);
  assert.deepEqual(ids(conversationTraceEvents(events, { native_thread_id: a, turns: [] })), ['a']);
});

test('native identity restores all resumed runs, excluding foreign threads', () => {
  const events = [req('a1', 1, a), { id: 'tool', runId: 1, type: 'item.completed' }, req('b', 2, b), req('a2', 3, a), { id: 'end', runId: 3, type: 'turn.completed' }];
  assert.deepEqual(ids(conversationTraceEvents(events, { native_thread_id: a, turns: [{ run_id: 1 }] })), ['a1', 'tool', 'a2', 'end']);
});

test('pending run works before native ID arrives and legacy history uses its saved runs', () => {
  const events = [{ id: 'old', runId: 1, type: 'session.request' }, { id: 'new', runId: 2, type: 'session.request' }];
  assert.deepEqual(ids(conversationTraceEvents(events, { pendingTurn: { run_id: 2 } })), ['new']);
  assert.deepEqual(ids(conversationTraceEvents(events, { turns: [{ run_id: 1 }] })), ['old']);
});

test('interleaved same-run transports do not leak foreign events or ambiguous boundaries', () => {
  const events = [req('a', 1, a, 'ws-a'), req('b', 1, b, 'ws-b'),
    { id: 'raw-a', runId: 1, type: 'network.ws.frame', request_id: 'ws-a' },
    { id: 'raw-b', runId: 1, type: 'network.ws.frame', request_id: 'ws-b' },
    { id: 'ambiguous', runId: 1, type: 'item.completed' }];
  assert.deepEqual(ids(conversationTraceEvents(events, { native_thread_id: a, turns: [{ run_id: 1 }] })), ['a', 'raw-a']);
});
