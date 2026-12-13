import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { DirectBackendProxy } from '../src/live/direct-proxy.js';
import { deriveModelTraceEvents } from '../src/live-server.js';
import { openCaptureStore } from '../src/live/capture-store.js';
import { retainCaptureEvent } from '../public/capture-retention.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { buildContextExport } from '../public/context-export.js';

test('real WebSocket relay: interleaved sessions, reconnect, images, compaction and disk restore preserve every input', { timeout: 20000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-ws-context-'));
  const store = await openCaptureStore(path.join(root, 'capture.json'));
  const events = [];
  const received = [];
  const errors = [];
  const expected = [];
  const clients = new Set();
  let seq = 0;
  let run = 1;
  const upstream = http.createServer();
  const wss = new WebSocketServer({ server: upstream });
  wss.on('connection', socket => socket.on('message', data => {
    try {
      const body = JSON.parse(String(data));
      received.push(String(data));
      const id = body.fixture_id;
      const output = body.generate === false ? [] : [
        { type: 'reasoning', encrypted_content: `opaque-${id}` },
        { type: 'function_call', id: `item-${id}`, call_id: `call-${id}`, name: 'read_page', arguments: '{"page":15}' }
      ];
      socket.send(JSON.stringify({ type: 'response.created', response: { id, status: 'in_progress', output: [] } }));
      // Split a completed item across WS fragments, interleaving other sessions.
      setTimeout(() => {
        for (let n = 0; n < 6; n++) socket.send(JSON.stringify({ type: 'response.output_text.delta', response_id: id, delta: 'stream' }));
        for (const [output_index, item] of output.entries()) {
          const bytes = JSON.stringify({ type: 'response.output_item.done', response_id: id, output_index, item });
          const middle = Math.floor(bytes.length / 2);
          socket.send(bytes.slice(0, middle), { fin: false });
          socket.send(bytes.slice(middle), { fin: true });
        }
        socket.send(JSON.stringify({ type: 'response.completed', response: { id, status: 'completed', output: [...output].reverse() } }));
      }, body.client_metadata.thread_id === 'A' ? 5 : 1);
    } catch (error) { errors.push(error); socket.close(); }
  }));
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  const proxy = new DirectBackendProxy({ port: 0, openAiOrigin: origin, chatgptOrigin: origin, getRunId: () => run,
    onEvent: event => {
      retainCaptureEvent(events, event, 20);
      for (const derived of deriveModelTraceEvents(event, { runId: event.runId, nextSeq: () => ++seq })) retainCaptureEvent(events, derived, 20);
    }
  });
  t.after(async () => {
    for (const socket of clients) socket.terminate();
    for (const socket of wss.clients) socket.terminate();
    await proxy.stop(); wss.close(); await new Promise(resolve => upstream.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  await proxy.start();
  const sessions = ['A', 'B'].map(id => ({ id, history: [], response: null, socket: null }));
  async function connect(session) {
    session.socket?.close();
    const socket = new WebSocket(`${proxy.baseUrl().replace('http:', 'ws:')}/v1/responses`);
    clients.add(socket); session.socket = socket;
    await once(socket, 'open');
  }
  function exchange(session, body) {
    return new Promise((resolve, reject) => {
      const items = [];
      const onError = error => { cleanup(); reject(error); };
      const onMessage = data => {
        const value = JSON.parse(String(data));
        if (value.type === 'response.output_item.done') items.push(value.item);
        if (value.type === 'response.completed') { cleanup(); resolve({ items, id: value.response.id }); }
      };
      const cleanup = () => { session.socket.off('message', onMessage); session.socket.off('error', onError); };
      session.socket.on('message', onMessage); session.socket.on('error', onError);
      session.socket.send(JSON.stringify(body));
    });
  }
  for (let step = 0; step < 8; step++) {
    const pending = [];
    for (const session of sessions) {
      if (step % 4 === 0) {
        run++;
        await connect(session);
        await exchange(session, { type: 'response.create', generate: false, input: [], fixture_id: `warm-${session.id}-${step}`, client_metadata: { thread_id: session.id } });
        session.history.push({ role: 'user', content: `Turn ${step / 4} for ${session.id}` });
      }
      if (step === 6) session.history = [{ type: 'compaction', encrypted_content: `compacted-${session.id}` }];
      const full = step % 4 === 0 || step === 6;
      const body = { type: 'response.create', stream: true, model: 'fixture', fixture_id: `${session.id}-${step}`,
        client_metadata: { thread_id: session.id, turn_id: `${session.id}-turn-${Math.floor(step / 4)}` },
        instructions: `Instructions ${step}`, tools: [], input: full ? structuredClone(session.history) : [session.history.at(-1)],
        ...(!full ? { previous_response_id: session.response } : {}) };
      expected.push({ id: body.fixture_id, input: structuredClone(session.history), body });
      const completion = exchange(session, body).then(({ items, id }) => {
        session.history.push(...items, { type: 'function_call_output', call_id: `call-${id}`, output: step % 2
          ? 'exact result \n " \\ \u4e2d\u6587' : [{ type: 'input_image', image_url: `data:image/png;base64,${Buffer.from('image'.repeat(100000)).toString('base64')}` }] });
        session.response = id;
      });
      pending.push(completion);
    }
    for (const completion of pending) await completion;
  }
  assert.deepEqual(errors, []);
  store.schedule(() => ({ events }));
  assert.equal(await store.flush(), true);
  const restored = (await openCaptureStore(path.join(root, 'capture.json'))).initial.events;
  const requests = restored.filter(event => event.type === 'model.request');
  assert.equal(requests.length, 20, '16 generations and 4 prewarms');
  for (const point of expected) {
    const event = requests.find(event => event.payload.request_body.fixture_id === point.id);
    assert.ok(event);
    const context = inspectRequestContext(restored, event.id, { scope: 'linked' });
    assert.deepEqual(context.chain.issues, [], point.id);
    assert.deepEqual(buildContextExport(context).context.input, point.input, point.id);
    assert.deepEqual(context.body, point.body);
    const source = restored.find(raw => raw.id === event.payload.source_event_id);
    assert.ok(received.includes(source.body_text), 'Proxy forwarded the exact original request text');
  }
  assert.equal(restored.some(event => event.type === 'model.response.delta'), false, 'Only auxiliary streaming noise evicted');
  t.diagnostic('Verified 16 inference snapshots, 2 threads, 4 user turns, fragmented frames, PDF-sized image inputs and durable reload.');
});
