import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { startServer } from '../src/live-server.js';

test('runner retains native IDs, resumes without replay, and preserves preceding captures', { timeout: 10000 }, async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-native-runner-'));
  const bin = path.join(cwd, 'codex');
  const threadId = '01234567-89ab-cdef-0123-456789abcdef';
  await fs.writeFile(bin, `#!/usr/bin/env node
console.log(JSON.stringify({type:'thread.started',thread_id:'${threadId}'}));
console.log(JSON.stringify({type:'fixture.args',args:process.argv.slice(2)}));
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}}));
`, { mode: 0o700 });
  await fs.mkdir(path.join(cwd, 'sessions'));
  await fs.writeFile(path.join(cwd, 'sessions', `rollout-${threadId}.jsonl`), [
    { type: 'session_meta', payload: { id: threadId } },
    { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: 42 }, model_context_window: 1000 } } }
  ].map(JSON.stringify).join('\n') + '\n');
  const app = await startServer({ port: 0, options: { runner: 'exec', proxy: false, codexBin: bin, codexHome: cwd, workdir: cwd, maxEvents: 20 } });
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws/terminal');
  const messages = [];
  ws.on('message', (data) => messages.push(JSON.parse(String(data))));
  t.after(async () => { ws.terminate(); app.stopRunner(); app.closeSockets(); await app.stopProxy(); await new Promise((resolve) => app.server.close(resolve)); await fs.rm(cwd, { recursive: true, force: true }); });
  await once(ws, 'open');
  const wait = (predicate) => new Promise((resolve) => {
    const listener = (data) => { const message = JSON.parse(String(data)); if (predicate(message)) { ws.off('message', listener); resolve(message); } };
    ws.on('message', listener);
  });
  async function run(task, thread_id) {
    const done = wait((message) => message.type === 'status' && message.status.state === 'exited');
    ws.send(JSON.stringify({ type: 'start', task, thread_id, cwd }));
    await done;
    return fetch(`${url}/api/snapshot`).then((res) => res.json());
  }
  const first = await run('First prompt');
  assert.equal(first.native_session.thread_id, threadId);
  assert.equal((await fetch(`${url}/api/native-context?thread_id=other`)).status, 404);
  assert.equal((await fetch(`${url}/api/native-context?thread_id=${threadId}`).then((r) => r.json())).context.used_tokens, 42);
  await fetch(`${url}/api/native-context?thread_id=${threadId}`);
  const observed = await fetch(`${url}/api/snapshot`).then((r) => r.json());
  assert.equal(observed.events.filter((e) => e.type === 'native.context').length, 1);
  assert.ok(messages.some((message) => message.type === 'native.session' && message.native_session.thread_id === threadId));
  const second = await run('Second prompt', threadId);
  const args = second.events.find((event) => event.runId === second.runId && event.type === 'fixture.args').payload.args;
  assert.deepEqual(args, ['exec', 'resume', '--json', '--skip-git-repo-check', '--', threadId, 'Second prompt']);
  assert.ok(second.events.some((event) => event.runId === first.runId && event.type === 'fixture.args'));
  const rejected = wait((message) => message.type === 'error');
  ws.send(JSON.stringify({ type: 'start', task: 'Bad replay', conversation: { turns: [{ user: 'old' }] } }));
  assert.match((await rejected).message, /Legacy context replay is disabled/);
  assert.equal((await fetch(`${url}/api/status`).then((res) => res.json())).runId, second.runId);
  for (let i = 0; i < 3; i++) await run(`Next ${i}`, threadId);
  const final = await fetch(`${url}/api/snapshot`).then((res) => res.json());
  assert.equal(final.events.length, 20);
  assert.ok(final.capture.dropped_events > 0);
});
