import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContextChain } from '../public/context-chain.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { deriveModelTraceEvents } from '../src/live-server.js';

const user = { type: 'message', role: 'user', content: 'user input' };
const a = { type: 'message', id: 'a', role: 'assistant', content: 'A' };
const b = { type: 'message', id: 'b', role: 'assistant', content: 'B' };
const req = (id, body = {}) => ({ id, runId: 1, type: 'model.request', payload: { transport_request_id: 'ws', request_body: { input: [user], ...body } } });
const done = (id, output) => ({ id: `done-${id}`, runId: 1, type: 'model.response.completed', payload: { transport_request_id: 'ws', response_id: id, status: 'completed', response: { id, output } } });
const item = (id, value, extra = {}) => ({ id, runId: 1, type: 'model.response.item', payload: { transport_request_id: 'ws', item: value, ...extra } });
const values = (events, id) => buildContextChain(events, id).linked.map(entry => entry.value);

test('selecting an unparsed truncated request never silently displays the preceding request', () => {
  const raw = { id: 'truncated', runId: 1, type: 'network.ws.frame', request_id: 'ws', direction: 'client_to_server', body_truncated: true };
  assert.equal(inspectRequestContext([req('q1'), done('r1', []), raw], raw.id), null);
});

test('non-stream response without an output field does not certify an empty continuation', () => {
  const events = [req('q1'), done('r1'), req('q2', { previous_response_id: 'r1', input: ['next'] })];
  assert.ok(buildContextChain(events, 'q2').issues.length);
});

test('non-stream final JSON retains all output, including opaque items not rendered as messages', () => {
  const opaque = { type: 'reasoning', encrypted_content: 'opaque' };
  const response = { id: 'r1', output: [opaque, a], status: 'completed' };
  let seq = 0;
  const raw = { id: 'http-final', runId: 1, request_id: 'ws', type: 'network.response', category: 'network', url: 'http://localhost/v1/responses', body_json: response };
  const derived = deriveModelTraceEvents(raw, { runId: 1, nextSeq: () => ++seq });
  assert.ok(derived.some(e => e.type === 'model.response.completed'));
  const events = [req('q1', { stream: false }), raw, ...derived, req('q2', { previous_response_id: 'r1', input: ['next'] })];
  assert.deepEqual(values(events, 'q2'), [user, opaque, a, 'next']);
  assert.deepEqual(buildContextChain(events, 'q2').issues, []);
});

test('response.created binds the response identity before the first done item', () => {
  const raw = { id: 'created', runId: 1, request_id: 'ws', type: 'network.ws.frame', category: 'network', url: 'ws://localhost/v1/responses', direction: 'server_to_client', body_json: { type: 'response.created', response: { id: 'r1' } } };
  const derived = deriveModelTraceEvents(raw, { runId: 1 });
  assert.equal(derived[0].type, 'model.response.started');
  assert.equal(derived[0].payload.response_id, 'r1');
});

test('older tool views exclude future results and preserve messages provenance', () => {
  const call = { type: 'function_call', call_id: 'tool', name: 'read', arguments: '{}' };
  const result = { type: 'function_call_output', call_id: 'tool', output: 'later result' };
  const later = req('q2', { previous_response_id: 'r1', messages: [result] });
  delete later.payload.request_body.input;
  const events = [req('q1'), done('r1', [call]), later];
  assert.deepEqual(buildContextChain(events, 'q1').calls[0].results, []);
  assert.equal(buildContextChain(events, 'q2').calls[0].results[0].source, 'messages[0]');
});

test('later duplicate response IDs cannot retroactively change an earlier input snapshot', () => {
  const events = [req('q1'), done('r1', [a]), req('q2', { previous_response_id: 'r1', input: ['next'] })];
  const before = values(events, 'q2');
  events.push(done('r2', []), req('q3'), done('r1', [b]));
  assert.deepEqual(values(events, 'q2'), before);
});

test('native streaming input uses done-item arrival order, not terminal output order', () => {
  const events = [req('q1', { stream: true }), item('b-first', b), item('a-second', a), done('r1', [a, b]),
    req('q2', { previous_response_id: 'r1', input: ['next'] })];
  assert.deepEqual(values(events, 'q2'), [user, b, a, 'next']);
});

test('CLI-confirmed mixed thread metadata resolves only within the same run', () => {
  const thread = { id: 'start', type: 'thread.started', stream: 'stdout', runId: 1, payload: { thread_id: 't' } };
  const metadata = { client_metadata: { thread_id: 't' } };
  for (const labelledFirst of [true, false]) {
    const first = req('first', labelledFirst ? metadata : {});
    const second = req('second', { ...(!labelledFirst ? metadata : {}), previous_response_id: 'r', input: ['new'] });
    const prior = done('r', [a]);
    const events = [thread, first, prior, second];
    assert.deepEqual(values(events, 'second'), [user, a, 'new']);
    assert.deepEqual(values(events.slice(1), 'second'), ['new']);
    assert.deepEqual(values([thread, first, prior, { ...second, runId: 2 }, { ...thread, id: 'start2', runId: 2 }], 'second'), ['new']);
    assert.deepEqual(values(events.map(e => ({ ...e, runId: 0 })), 'second'), ['new']);
    assert.deepEqual(values([...events, { ...thread, id: 'other', payload: { thread_id: 'other' } }], 'second'), ['new']);
    prior.payload.thread_id = 't';
    assert.deepEqual(values(events, 'second'), [user, a, 'new']);
  }
});

test('replayed item IDs count once and a conflicting terminal cannot silently replace a missing item', () => {
  const first = req('first', { stream: true });
  const second = req('second', { previous_response_id: 'r', input: ['new'] });
  const repeated = [first, item('original', a), item('replay', { ...a })];
  assert.deepEqual(values([...repeated, done('r', [a]), second], 'second'), [user, a, 'new']);
  for (const stream of [
    [...repeated, done('r', [a, b])],
    [first, item('original', a), item('conflict', { ...a, content: 'changed' }), done('r', [a])],
    [first, item('original', a), done('r', [b])],
    [first, item('original', a), item('second', b), done('r', [a, a])]
  ]) {
    const chain = buildContextChain([...stream, second], 'second');
    assert.deepEqual(chain.linked.map(entry => entry.value), ['new']);
    assert.ok(chain.issues.length);
  }
  const anonymous = { type: 'message', role: 'assistant', content: 'same' };
  assert.deepEqual(values([first, item('1', anonymous), item('2', anonymous), done('r', [anonymous, anonymous]), second], 'second'),
    [user, anonymous, anonymous, 'new']);
});

test('text-only final output after commentary is displayed but never turned into a continuation item', () => {
  const fragment = (id, index, text, item_id) => ({ id, runId: 1, type: 'model.response.message',
    payload: { transport_request_id: 'ws', output_source: 'output_text.done', output_index: index, item_id, text } });
  const progress = { ...a, phase: 'commentary' };
  const events = [req('q', { stream: true }), fragment('comment', 0, 'A', 'a'),
    item('progress', progress, { output_index: 0 }), fragment('final', 1, 'Final only', 'b'), done('r', [])];
  const view = inspectRequestContext(events, 'q', { scope: 'linked' });
  assert.equal(view.reply, 'Final only');
  assert.equal(view.replySource, 'model');
  assert.deepEqual(view.chain.current.output, [progress]);
  assert.deepEqual(view.input, [user]);
  assert.equal(inspectRequestContext(events.filter(e => e.id !== 'final'), 'q').reply, '');
  assert.equal(inspectRequestContext(events.slice(0, -1), 'q').reply, '');
  const byIndex = events.map(e => ({ ...e, payload: { ...e.payload, item_id: null } }));
  assert.equal(inspectRequestContext(byIndex, 'q').reply, 'Final only');
});

test('CLI fallback does not cross a new turn or an explicit turn mismatch', () => {
  const first = req('q', { client_metadata: { turn_id: 'one' } });
  const final = { type: 'item.completed', runId: 1, payload: { item: { type: 'agent_message', phase: 'final_answer', text: 'answer' } } };
  assert.equal(inspectRequestContext([first, final], 'q').reply, 'answer');
  assert.equal(inspectRequestContext([first, { ...final, turn_id: 'two' }], 'q').reply, '');
  assert.equal(inspectRequestContext([first, { runId: 1, type: 'turn.started' }, final], 'q').reply, '');
});

test('anonymous done items are not duplicated by the terminal snapshot', () => {
  const anonymous = { type: 'reasoning', encrypted_content: 'opaque' };
  const events = [req('q1', { stream: true }), item('anonymous', anonymous), done('r1', [anonymous]),
    req('q2', { previous_response_id: 'r1', input: ['next'] })];
  assert.deepEqual(values(events, 'q2'), [user, anonymous, 'next']);
});

test('missing streamed completion items are not silently replaced with terminal-only evidence', () => {
  const events = [req('q1', { stream: true }), done('r1', [a]), req('q2', { previous_response_id: 'r1', input: ['next'] })];
  const chain = buildContextChain(events, 'q2');
  assert.ok(chain.issues.length);
  assert.deepEqual(chain.linked.map(entry => entry.value), ['next']);
});

test('truncated ancestor response makes continuation incomplete even if request JSON survived', () => {
  const response = done('r1', [a]); response.payload.source_event_id = 'raw-response';
  const events = [req('q1'), { id: 'raw-response', type: 'network.ws.frame', body_truncated: true }, response,
    req('q2', { previous_response_id: 'r1', input: ['next'] })];
  assert.ok(buildContextChain(events, 'q2').issues.length);
});

test('late output for a completed response never contaminates another request on the same socket', () => {
  const events = [req('q1'), done('r1', [a]), req('q2', { stream: true, input: ['second'] }),
    item('late', { ...b, content: 'old response late output' }, { response_id: 'r1' }),
    item('actual', b, { response_id: 'r2' }), done('r2', [b]),
    req('q3', { previous_response_id: 'r2', input: ['third'] })];
  assert.deepEqual(values(events, 'q3'), ['second', b, 'third']);
});

test('unresolved item references and server conversation state are never certified as expanded input', () => {
  for (const body of [{ input: [{ type: 'item_reference', id: 'unseen' }] }, { input: [user], conversation: 'server-only' }]) {
    assert.ok(buildContextChain([req('q1', body)], 'q1').issues.length);
  }
});

test('failed and incomplete Responses terminal frames retain error identity and partial evidence', () => {
  for (const type of ['response.failed', 'response.incomplete']) {
    const response = { id: 'r-failed', status: type.slice(9), output: [a], incomplete_details: { reason: 'limit' } };
    const derived = deriveModelTraceEvents({ id: 'wire', runId: 1, category: 'network', type: 'network.ws.frame',
      request_id: 'ws', url: 'wss://chatgpt.com/backend-api/codex/responses', direction: 'server_to_client', body_json: { type, response } }, { runId: 1 });
    assert.equal(derived[0]?.type, 'model.response.error');
    assert.equal(derived[0].payload.response_id, 'r-failed');
    assert.deepEqual(derived[0].payload.response, response);
  }
});

test('multiple SSE output items sharing one HTTP source are all preserved', () => {
  let seq = 0;
  const bodies = [{ type: 'response.output_item.done', output_index: 0, item: a },
    { type: 'response.output_item.done', output_index: 1, item: b },
    { type: 'response.completed', response: { id: 'r1', status: 'completed', output: [a, b] } }];
  const raw = { id: 'http-response', runId: 1, category: 'network', type: 'network.response', request_id: 'ws',
    url: 'http://localhost/v1/responses', body_text: bodies.map(body => `data: ${JSON.stringify(body)}\n\n`).join('') };
  const events = [req('q1', { stream: true }), raw, ...deriveModelTraceEvents(raw, { runId: 1, nextSeq: () => ++seq }),
    req('q2', { previous_response_id: 'r1', input: ['next'] })];
  assert.deepEqual(values(events, 'q2'), [user, a, b, 'next']);
  assert.deepEqual(buildContextChain(events, 'q2').issues, []);
});
