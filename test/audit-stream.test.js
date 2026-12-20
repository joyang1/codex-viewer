import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { DirectBackendProxy } from '../src/live/proxy/direct-proxy-core.js';
import { createExchangeTracker } from '../src/live/proxy/ws-relay.js';
import { enrichWsFrame } from '../src/live/proxy/body-capture.js';
import { deriveModelTraceEvents } from '../src/live/model-trace.js';
import { assistantMessageText, capturedAssistantText } from '../public/conversation-output.js';

const create = (turn_id) => ({ type: 'response.create', client_metadata: { turn_id } });
const started = (id) => ({ type: 'response.created', response: { id } });
const completed = (id, output = []) => ({ type: 'response.completed', response: { id, output } });
const delta = (item_id, text) => ({ type: 'response.output_text.delta', item_id, delta: text });
const message = (id, text) => ({ type: 'message', role: 'assistant', id, content: [{ type: 'output_text', text }] });

test('late item-only WS frames stay with their original request, even after completion', () => {
  const tracker = createExchangeTracker('socket');
  const a = tracker.track(create('A'), true);
  tracker.track(started('ra'), false);
  tracker.track({ type: 'response.output_item.added', item: message('ma', '') }, false);
  const b = tracker.track(create('B'), true);
  tracker.track(started('rb'), false);
  tracker.track({ type: 'response.output_item.added', response_id: 'rb', item: message('mb', '') }, false);
  assert.equal(tracker.track(delta('mb', 'B'), false), b);
  tracker.track(completed('ra'), false);
  b.activity = 1;
  assert.equal(tracker.track(delta('ma', 'late'), false), a);
  assert.equal(b.activity, 1);
  assert.deepEqual(tracker.pending, [b]);
});

test('WS ambiguous events do not consume a request or let an unknown delta claim a new turn', () => {
  const tracker = createExchangeTracker('socket');
  const a = tracker.track(create('A'), true);
  const b = tracker.track(create('B'), true);
  assert.equal(tracker.track({ ...delta('old', 'late'), response_id: 'stale' }, false).request_id, 'socket');
  assert.equal(tracker.track({ type: 'error' }, false).request_id, 'socket');
  assert.deepEqual(tracker.pending, [a, b]);
  assert.equal(tracker.track({ type: 'response.created', response: { id: 'rb', metadata: { turn_id: 'B' } } }, false), b);
  assert.equal(tracker.track(started('ra'), false), a);
  assert.equal(tracker.track(completed('rb'), false), b);
  assert.deepEqual(tracker.pending, [a]);
});

test('an error referencing a client event cannot cancel another WS request, even when repeated', () => {
  const tracker = createExchangeTracker('socket');
  const a = tracker.track({ ...create('A'), event_id: 'a' }, true);
  const b = tracker.track({ ...create('B'), event_id: 'b' }, true);
  const error = { type: 'error', error: { event_id: 'b' } };
  assert.equal(tracker.track(error, false), b);
  assert.equal(tracker.track(error, false), b);
  assert.equal(tracker.track({ type: 'error', error: { event_id: 'other' } }, false).request_id, 'socket');
  assert.deepEqual(tracker.pending, [a]);
});

test('unparseable WS frames cannot start a deadline or finish a request by matching nested bytes', () => {
  const tracker = createExchangeTracker('socket');
  tracker.track(null, true, Buffer.from('ping'));
  assert.equal(tracker.pending.length, 0);
  const a = tracker.track(create('A'), true);
  tracker.track(null, false, Buffer.from('{"nested":{"type":"response.completed"}}'));
  assert.deepEqual(tracker.pending, [a]);
  const prefix = JSON.stringify(create('fake'));
  assert.equal(enrichWsFrame(prefix + 'invalid', false, prefix.length, 1024).body_json, null);
});

async function localRelay(t, options = {}, route = '/v1/responses') {
  const upstream = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(upstream, 'listening');
  const origin = 'http://127.0.0.1:' + upstream.address().port;
  const events = [];
  const proxy = new DirectBackendProxy({
    port: 0, openAiOrigin: origin, chatgptOrigin: origin, responseTimeoutMs: 200,
    onEvent: (event) => events.push(event), ...options
  });
  t.after(async () => {
    await proxy.stop();
    for (const socket of upstream.clients) socket.terminate();
    upstream.close();
  });
  await proxy.start();
  const connected = once(upstream, 'connection');
  const client = new WebSocket(proxy.baseUrl().replace('http:', 'ws:') + route);
  await once(client, 'open');
  const [server] = await connected;
  return { client, server, events };
}

test('resident socket binds each response.create to its turn, including late frames', { timeout: 5000 }, async t => {
  let current = 1;
  const { client, server, events } = await localRelay(t, {
    getRunId: () => 99, getAppRunId: () => current, responseTimeoutMs: 2500
  }, '/_cv/app/responses');
  async function send(socket, payload) {
    const received = once(socket === client ? server : client, 'message');
    socket.send(JSON.stringify(payload));
    await received;
  }
  await send(client, create('A'));
  await send(server, started('first'));
  await send(server, completed('first', [message('a', 'done')]));
  current = 2;
  await send(client, create('B'));
  await send(server, started('second'));
  await send(server, delta('a', 'late'));
  await send(server, completed('second'));
  const frames = events.filter(e => e.type === 'network.ws.frame');
  assert.deepEqual(frames.map(e => e.runId), [1, 1, 1, 2, 2, 1, 2]);
  assert.equal(frames[5].request_id, frames[0].request_id);
  assert.notEqual(frames[3].request_id, frames[0].request_id);
});

test('a silent second WS request times out without closing its active sibling', { timeout: 5000 }, async (t) => {
  let signalTimeout;
  const expired = new Promise((resolve) => { signalTimeout = resolve; });
  const timeouts = [];
  const { client, server } = await localRelay(t, {
    responseTimeoutMs: 500,
    onEvent(event) {
      if (event.error_code === 'ETIMEDOUT') {
        timeouts.push(event.turn_id);
        signalTimeout();
      }
    }
  });
  for (const turn of ['A', 'B']) {
    client.send(JSON.stringify(create(turn)));
    await once(server, 'message');
    server.send(JSON.stringify(started(turn)));
    await once(client, 'message');
  }
  const replies = on(client, 'message', { signal: t.signal });
  const sendDelta = (text) => server.send(JSON.stringify({ ...delta('ma', text), response_id: 'A' }));
  const tick = setInterval(() => {
    if (server.readyState === WebSocket.OPEN) sendDelta('x');
  }, 30);
  t.after(() => clearInterval(tick));
  await expired;
  clearInterval(tick);
  assert.equal(client.readyState, WebSocket.OPEN);
  // Clearing the interval does not drain frames already in flight. Queue a
  // final delta deliberately and consume all replies in wire order.
  sendDelta('tail');
  const end = JSON.stringify(completed('A'));
  server.send(end);
  let lastDelta;
  for await (const [data] of replies) {
    const body = JSON.parse(data);
    if (body.type === 'response.completed') {
      assert.equal(String(data), end);
      break;
    }
    assert.equal(body.type, 'response.output_text.delta');
    assert.equal(body.response_id, 'A');
    lastDelta = body.delta;
  }
  assert.equal(lastDelta, 'tail');
  assert.deepEqual(timeouts, ['B']);
});

test('opaque and over-limit traffic is forwarded byte-for-byte without a synthetic timeout', { timeout: 5000 }, async (t) => {
  const { client, server, events } = await localRelay(t, { maxWsBytes: 96 });
  const opaque = Buffer.from([0, 1, 255]);
  client.send(opaque);
  assert.deepEqual((await once(server, 'message'))[0], opaque);
  client.send(JSON.stringify(create('A')));
  await once(server, 'message');
  const large = JSON.stringify({ padding: 'a'.repeat(1024), ...completed('ra') });
  server.send(large);
  assert.equal(String((await once(client, 'message'))[0]), large);
  await delay(300);
  assert.equal(client.readyState, WebSocket.OPEN);
  assert.equal(events.some((e) => e.type === 'network.ws.error'), false);
});

test('a failed observer cannot prevent WS open, forwarding or normal close', { timeout: 5000 }, async (t) => {
  function failObserver() { throw new Error('unavailable observer'); }
  const { client, server } = await localRelay(t, { onEvent: failObserver, onUpstreamStatus: failObserver });
  const request = JSON.stringify({ ...create('A'), input: [{ role: { toString: null } }] });
  const frame = enrichWsFrame(request, false, 1024, 1024);
  assert.equal(frame.body_text, request);
  assert.ok(frame.body_decode_error);
  assert.deepEqual(trace('', { ...frame, type: 'network.ws.frame', direction: 'client_to_server' }), []);
  client.send(request);
  assert.equal(String((await once(server, 'message'))[0]), request);
  const end = JSON.stringify(completed('ra'));
  server.send(end);
  assert.equal(String((await once(client, 'message'))[0]), end);
  server.close(1000);
  assert.equal((await once(client, 'close'))[0], 1000);
});

test('an upstream close code is not replaced by an inferred unfinished WS request', { timeout: 5000 }, async (t) => {
  const { client, server } = await localRelay(t);
  client.send(JSON.stringify(create('A')));
  await once(server, 'message');
  server.close(4001, 'side closed');
  const [code, reason] = await once(client, 'close');
  assert.equal(code, 4001);
  assert.equal(String(reason), 'side closed');
});

for (const path of ['/v1/responses', '/side']) {
  test('WS stalled CONNECT is released and only capture routes affect health: ' + path, { timeout: 5000 }, async (t) => {
    const sockets = new Set();
    const tunnel = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('data', () => {}); // Accept CONNECT, but never answer or dial out.
    });
    tunnel.listen(0, '127.0.0.1');
    await once(tunnel, 'listening');
    const env = process.env;
    process.env = { ws_proxy: 'http://127.0.0.1:' + tunnel.address().port };
    const origin = 'http://fixture.invalid';
    const statuses = [], events = [], errors = [];
    const proxy = new DirectBackendProxy({
      port: 0, openAiOrigin: origin, chatgptOrigin: origin, upstreamTimeoutMs: 200,
      onUpstreamStatus: (status) => statuses.push(status.state),
      onError: (error) => errors.push(error.code), onEvent: (event) => events.push(event.type)
    });
    t.after(async () => {
      process.env = env;
      await proxy.stop();
      for (const socket of sockets) socket.destroy();
      tunnel.close();
    });
    await proxy.start();
    const accepted = once(tunnel, 'connection');
    const client = new WebSocket(proxy.baseUrl().replace('http:', 'ws:') + path);
    const closed = once(client, 'close');
    const [socket] = await accepted;
    const [request] = await once(socket, 'data');
    assert.match(String(request), /^CONNECT fixture\.invalid:80 /);
    assert.equal((await closed)[0], 1011);
    const capture = path === '/v1/responses';
    assert.deepEqual(statuses, capture ? ['error'] : []);
    assert.deepEqual(errors, capture ? ['ETIMEDOUT'] : []);
    if (!capture) assert.deepEqual(events, []);
    assert.equal(proxy.relays.size, 0);
    if (!socket.destroyed) await once(socket, 'close', { signal: AbortSignal.timeout(1000) });
    assert.equal(sockets.size, 0);
  });
}

function trace(body_text, extra = {}) {
  let seq = 0;
  return deriveModelTraceEvents({
    id: 'wire', category: 'network', type: 'network.response', request_id: 'req',
    url: 'http://127.0.0.1/v1/responses', body_text, ...extra
  }, { runId: 1, nextSeq: () => ++seq });
}
const sse = (body) => 'data: ' + JSON.stringify(body) + '\n\n';

test('SSE never promotes an unterminated captured prefix to a terminal event or reads past DONE', () => {
  const first = sse(delta('m', 'partial'));
  const cut = trace(first + sse(completed('r')).trimEnd(), { body_truncated: true });
  assert.deepEqual(cut.map((e) => e.type), ['model.response.delta']);
  const ended = trace('\uFEFF' + first + 'data: [DONE]\n\n' + sse(delta('m', 'late')));
  assert.equal(capturedAssistantText(ended, 1), 'partial');
});

test('completed snapshots supply missing assistant text without inventing streamed done items', () => {
  const output = [message('a', 'first'), { type: 'reasoning', text: 'opaque' },
    { ...message('u', 'input'), role: 'user' }, message('b', 'second')];
  const events = trace(sse(delta('a', 'fir')) + sse(completed('r', output)) + sse(delta('a', 'late')));
  assert.equal(events.some((e) => e.payload.message), false);
  assert.equal(capturedAssistantText(events, 1), 'first\n\nsecond');
  const json = trace('', { body_json: { id: 'r', output } });
  assert.equal(capturedAssistantText(json.slice(0, -1), 1), 'first\n\nsecond');
  assert.equal(capturedAssistantText(json, 1), 'first\n\nsecond');
});

test('incomplete done snapshots are errors and retain all actual assistant parts, not tool or reasoning text', () => {
  const item = message('a', 'start ');
  item.content.push({ type: 'reasoning', text: 'private' }, ...Array(12).fill({ type: 'output_text', text: 'a' }));
  const output = [item, { type: 'function_call', content: 'tool' }, { role: 'user', content: 'input' }];
  const response = { id: 'r', status: 'incomplete', output };
  const expected = 'start ' + 'a'.repeat(12);
  assert.deepEqual(output.map(assistantMessageText), [expected, '', '']);
  for (const events of [trace(sse({ type: 'response.done', response })), trace('', { body_json: response })]) {
    assert.deepEqual(events.map((e) => e.type), ['model.response.error']);
    assert.equal(capturedAssistantText(events, 1), expected);
  }
});

test('output_text.done replaces its own part only and late deltas cannot extend it', () => {
  const part = (content_index, text) => ({ type: 'response.output_text.done', item_id: 'm', content_index, text });
  const bodies = [delta('m', 'par'), part(0, 'first '), delta('m', 'late'), part(1, 'second')];
  const events = trace(bodies.map(sse).join(''));
  assert.equal(capturedAssistantText(events, 1), 'first second');
});

test('chat SSE keeps interrupted text but does not manufacture completion on disconnect or error', () => {
  const chat = { url: 'http://127.0.0.1/v1/chat/completions' };
  const text = sse({ id: 'c', choices: [{ index: 0, delta: { content: 'partial' } }] });
  for (const events of [trace(text, chat), trace(text, { ...chat, body_truncated: true })]) {
    assert.equal(capturedAssistantText(events, 1), 'partial');
    assert.equal(events.some((e) => e.type === 'model.response.completed'), false);
  }
  const failed = trace(text + sse({ error: { message: 'interrupted' } }), chat);
  assert.deepEqual(failed.map((e) => e.type), ['model.response.message', 'model.response.error']);
  const ok = trace(text + 'data: [DONE]\n\n', chat);
  assert.equal(ok.at(-1).type, 'model.response.completed');
  const alternative = { index: 1, delta: { content: 'unrelated' } };
  const finished = trace(text + sse({ choices: [alternative, { index: 0, finish_reason: 'stop' }] }) +
    sse({ choices: [], usage: { completion_tokens: 3 } }) + 'data: [DONE]\n\n', chat);
  assert.equal(capturedAssistantText(finished, 1), 'partial');
  assert.equal(finished.at(-1).usage.output_tokens, 3);
});
