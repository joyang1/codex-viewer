import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as yieldIO } from 'node:timers/promises';
import { createCaptureBuffer } from '../src/live/capture-buffer.js';
import { openCaptureStore } from '../src/live/capture-store.js';
import { createDelivery } from '../src/live/event-delivery.js';
import { buildTraceExport, traceBlob } from '../public/trace-tools.js';
import { pendingSnapshot } from '../public/run-controls.js';

const event = (id, type = 'model.request') => ({ id, type, runId: 1 });
const bytes = (events) => events.reduce((sum, e) => sum + Buffer.byteLength(JSON.stringify(e)), 0);

async function archive(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cv-audit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'capture.json');
}

async function flush(store, events, meta = {}) {
  store.schedule(() => ({ ...meta, events }));
  assert.equal(await store.flush(), true, store.status().error);
}

test('legacy checkpoint upgrades, compacts and replays only the current generation after a torn append', async (t) => {
  const file = await archive(t);
  const a = event('a'), b = event('b'), c = event('c'), d = event('d');
  await writeFile(file, JSON.stringify({ events: [a], runId: 1 }));
  const store = await openCaptureStore(file, { compactAfter: 1 });
  assert.deepEqual(store.initial.events, [a]);
  await flush(store, [a, b]);
  await flush(store, [b, c]);
  const stale = await readFile(file + '.journal');
  await flush(store, [c]);
  await writeFile(file + '.journal', stale);
  await flush(store, [c, d], { runId: 2 });
  await appendFile(file + '.journal', Buffer.from([0x7b, 0x22, 0xe2, 0x82]));
  const restored = await openCaptureStore(file);
  assert.deepEqual(restored.initial.events, [c, d]);
  assert.equal(restored.initial.runId, 2);
  await flush(restored, [d]);
  assert.deepEqual((await openCaptureStore(file)).initial.events, [d]);
});

test('an orphan journal is never silently discarded', async (t) => {
  const file = await archive(t);
  const store = await openCaptureStore(file);
  const a = event('a');
  await flush(store, [a]);
  await flush(store, [a, event('b')]);
  const journal = await readFile(file + '.journal');
  await rename(file, file + '.bak');
  await assert.rejects(openCaptureStore(file), /journal/i);
  assert.deepEqual(await readFile(file + '.journal'), journal);
});

test('a missing journal forces a fresh base instead of losing previously appended events', async (t) => {
  const file = await archive(t);
  const store = await openCaptureStore(file);
  const a = event('a'), b = event('b'), c = event('c');
  await flush(store, [a]);
  await flush(store, [a, b]);
  await rename(file + '.journal', file + '.bak');
  await flush(store, [b, c]);
  assert.deepEqual((await openCaptureStore(file)).initial.events, [b, c]);
});

test('a malformed committed removal cannot delete individual characters of an ID', async (t) => {
  const file = await archive(t);
  await writeFile(file, JSON.stringify({ generation: 'base', events: [event('a'), event('b')] }));
  const row = JSON.stringify({ generation: 'base', removed: 'ab', events: [], meta: {} }) + '\n';
  await writeFile(file + '.journal', row);
  await assert.rejects(openCaptureStore(file), /journal/i);
  assert.equal(await readFile(file + '.journal', 'utf8'), row);
});

test('invalid checkpoints cannot poison the last recoverable event list', async (t) => {
  const file = await archive(t);
  const store = await openCaptureStore(file);
  const a = event('a'), b = event('b');
  await flush(store, [a]);
  store.schedule(() => ({ events: [a, b, b] }));
  assert.equal(await store.flush(), false);
  assert.deepEqual((await openCaptureStore(file)).initial.events, [a]);
  await flush(store, [b]);
  assert.deepEqual((await openCaptureStore(file)).initial.events, [b]);
});

test('restoring with smaller budgets drops deltas before counting bytes or discarding evidence', () => {
  const request = event('q'), delta = event('d', 'model.response.delta');
  const aux = { ...event('x', 'item.updated'), text: '\u754c' };
  const complete = event('c', 'turn.completed');
  const events = [request, delta, aux, complete];
  const limit = bytes([request, aux, complete]);
  const buffer = createCaptureBuffer(events, 3, limit);
  assert.deepEqual(buffer.initialDrops, [delta]);
  assert.deepEqual(events, [request, aux, complete]);
  assert.equal(buffer.bytes, limit);
  const next = event('next');
  assert.deepEqual(buffer.add(next), [aux]);
  assert.equal(buffer.bytes, bytes(events));
});

test('soft limits preserve the terminal boundary used by reconnect recovery', () => {
  const request = { ...event('q', 'session.request'), payload: { submission_id: 's' } };
  for (const outcome of ['completed', 'stopped', 'interrupted']) {
    const terminal = event('end', 'session.' + outcome);
    if (outcome === 'stopped') terminal.payload = { stopped: true };
    const late = event('late', 'turn.completed');
    const restored = [request, event('d', 'model.response.delta'), terminal, late];
    const live = [];
    const buffer = createCaptureBuffer(live, 1, 4096);
    for (const entry of restored) buffer.add(entry);
    const replay = createCaptureBuffer(restored, 1, 4096);
    assert.deepEqual(live, [request, terminal, late]);
    assert.deepEqual(restored, live);
    assert.equal(replay.bytes, bytes(live));
    const recovered = pendingSnapshot({ submission_id: 's' }, { runId: 2, events: restored });
    if (outcome === 'completed') assert.equal(recovered.status.exitCode, 0);
    else assert.equal(recovered.status.outcome, outcome);
  }
});

test('only a preceding success in the same run makes session.completed redundant', () => {
  const request = { ...event('q', 'session.request'), payload: { submission_id: 's' } };
  const turn = { ...event('t', 'turn.completed'), usage: { output_tokens: 3 } };
  const other = { ...event('other', 'session.completed'), runId: 2 };
  const end = event('end', 'session.completed');
  const events = [request, turn, other];
  const buffer = createCaptureBuffer(events, 2, 4096);
  assert.deepEqual(buffer.add(end), [end]);
  assert.deepEqual(events, [request, turn, other]);
  assert.equal(buffer.bytes, bytes(events));
  assert.equal(pendingSnapshot({ submission_id: 's' }, { runId: 2, events }).status.exitCode, 0);

  const restored = [request, turn, end, other, event('aux', 'item.updated')];
  const replay = createCaptureBuffer(restored, 3, 4096);
  assert.deepEqual(replay.initialDrops.map((entry) => entry.id), ['aux', 'end']);
  assert.deepEqual(restored, events);
  const later = [request, turn, event('retry', 'turn.started'), end];
  assert.deepEqual(createCaptureBuffer(later, 2, 4096).initialDrops, []);
});

function socket() {
  return {
    readyState: 1,
    bufferedAmount: 0,
    messages: [],
    send(wire) { this.messages.push(JSON.parse(wire)); },
    close(code) { this.closed = code; this.readyState = 2; }
  };
}

test('a slow final snapshot chunk cannot lose queued updates or stall another viewer', async () => {
  const ws = socket(), peer = socket();
  const delivery = createDelivery(new Set([ws, peer]));
  const events = Array.from({ length: 200 }, (_, i) => event(String(i)));
  const meta = { type: 'snapshot', stats: { event_count: 200 } };
  const replay = delivery.snapshot(ws, meta, events, true);
  assert.equal(ws.messages[0].type, 'snapshot.chunk');
  ws.bufferedAmount = 33 * 1024 * 1024;
  const update = { type: 'codex.event', event: event('live'), evicted_event_ids: ['0'] };
  events.push(update.event);
  meta.stats.event_count++;
  delivery.broadcast(update);
  await yieldIO();
  ws.bufferedAmount = 0;
  delivery.send(ws, { type: 'status' });
  await replay;
  assert.equal(ws.closed, undefined);
  assert.deepEqual(peer.messages, [update]);
  assert.deepEqual(ws.messages.map((m) => m.type), ['snapshot.chunk', 'snapshot', 'codex.event', 'status']);
  assert.equal(ws.messages[1].stats.event_count, 200);
  assert.deepEqual(ws.messages[1].events, []);
  assert.deepEqual(ws.messages[2], update);
});

test('export preserves Unicode separators and freezes the unfiltered selection before hydration', async () => {
  const entry = { ...event('n', 'network.request'), deferred_body: true };
  const events = [entry, event('m')];
  const trace = buildTraceExport(events);
  const original = { ...event('n', 'network.request'), body_text: 'a\u2028b\u2029c' };
  const blob = await traceBlob(trace, async () => {
    events.push(event('later'));
    return original;
  });
  const value = JSON.parse(await blob.text());
  assert.deepEqual(value.events, [original, event('m')]);
  assert.equal(value.exported_event_count, value.events.length);
});

test('a deferred export cannot silently substitute another run or an unresolved stub', async () => {
  const entry = { ...event('n', 'network.request'), deferred_body: true };
  const trace = buildTraceExport([entry]);
  await assert.rejects(traceBlob(trace, async () => ({ ...event('n', 'network.request'), runId: 2 })));
  await assert.rejects(traceBlob(trace, async () => entry));
});
