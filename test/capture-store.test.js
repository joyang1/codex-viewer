import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openCaptureStore } from '../src/live/capture-store.js';
import { startServer } from '../src/live-server.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-capture-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, file: path.join(root, 'private', 'capture.json') };
}
const snapshot = () => ({ runId: 2, events: [
  { id: 'network-1-9', runId: 1, type: 'network.ws.frame', body_json: { type: 'response.create', input: ['original'] } },
  { id: 'local-1-42', runId: 1, type: 'model.request', payload: { source_event_id: 'network-1-9', request_body: { input: ['original'] } } },
], capture: { dropped_events: 478, truncated_payloads: 0 } });

test('private atomic checkpoints survive restart and preserve original JSON exactly', async (t) => {
  const { file } = await fixture(t);
  const store = await openCaptureStore(file);
  assert.equal(store.initial, null);
  const value = snapshot();
  store.schedule(() => value);
  assert.equal(await store.flush(), true);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  const restored = await openCaptureStore(file);
  assert.deepEqual(restored.initial.events, value.events);
  assert.deepEqual(restored.initial.capture, value.capture);
  assert.ok(store.status().saved_at);
});

test('malformed archives and symlinks fail closed rather than overwriting evidence', async (t) => {
  const { file, root } = await fixture(t);
  await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, '{broken');
  await assert.rejects(openCaptureStore(file));
  assert.equal(await fs.readFile(file, 'utf8'), '{broken');
  await fs.writeFile(file, JSON.stringify({ events: [{ id: 'same', type: 'x' }, { id: 'same', type: 'x' }] }));
  await assert.rejects(openCaptureStore(file), /duplicate/);
  const link = path.join(root, 'link.json');
  await fs.symlink(file, link);
  await assert.rejects(openCaptureStore(link), /regular file/);
});

test('failed checkpoint reports the error and retains the previous valid archive', async (t) => {
  const { file } = await fixture(t);
  const store = await openCaptureStore(file);
  store.schedule(snapshot);
  assert.equal(await store.flush(), true);
  await fs.rename(path.dirname(file), `${path.dirname(file)}-moved`);
  store.schedule(snapshot);
  assert.equal(await store.flush(), false);
  assert.ok(store.status().error);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(`${path.dirname(file)}-moved`, 'capture.json'), 'utf8')).events, snapshot().events);
});

test('service restores capture without launching Codex or claiming missing history recovered', async (t) => {
  const { file, root } = await fixture(t);
  await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, JSON.stringify(snapshot()), { mode: 0o600 });
  const app = await startServer({ port: 0, options: { proxy: false, workdir: root, captureFile: file } });
  t.after(async () => { app.closeSockets(); await app.stopProxy(); await app.flushCapture(); await new Promise((resolve) => app.server.close(resolve)); });
  const restored = await fetch(`http://127.0.0.1:${app.server.address().port}/api/snapshot`).then((r) => r.json());
  assert.deepEqual(restored.events, snapshot().events);
  assert.equal(restored.runId, 2);
  assert.notEqual(restored.status.state, 'running');
  assert.equal(restored.capture.dropped_events, 478);
  assert.equal(restored.capture.dropped_context_events, null);
  assert.equal(restored.capture.persistence.enabled, true);
});
