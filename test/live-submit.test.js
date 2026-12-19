import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { startServer } from '../src/live-server.js';
import { conversationFailure } from '../public/conversation-outcome.js';

test('pre-model process failure persists its stderr in status and capture, then clears on the next run', { timeout: 10000 }, async t => {
  const app = await startServer({ port: 0, options: { proxy: false } });
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws/terminal');
  t.after(async () => { ws.terminate(); app.stopRunner(); app.closeSockets(); await app.stopProxy(); await new Promise(resolve => app.server.close(resolve)); });
  await once(ws, 'open');
  function completed() {
    return new Promise(resolve => {
      const listen = raw => {
        const message = JSON.parse(String(raw));
        if (message.type === 'status' && ['failed', 'exited'].includes(message.status.state)) { ws.off('message', listen); resolve(message.status); }
      };
      ws.on('message', listen);
    });
  }
  const failed = completed();
  ws.send(JSON.stringify({ type: 'start', command: `${JSON.stringify(process.execPath)} -e "process.stderr.write('No prompt provided via stdin.');process.exitCode=1"` }));
  assert.match((await failed).error, /No prompt provided via stdin/);
  const snapshot = await fetch(`${url}/api/snapshot`).then(res => res.json());
  const failures = snapshot.events.filter(event => event.type === 'session.failed');
  assert.equal(failures.length, 1);
  assert.equal(failures[0].payload.exit_code, 1);
  assert.match(failures[0].payload.error, /No prompt provided via stdin/);
  assert.equal(snapshot.events.some(event => event.type === 'model.request'), false);
  const success = completed();
  ws.send(JSON.stringify({ type: 'start', command: `${JSON.stringify(process.execPath)} -e "process.exitCode=0"` }));
  assert.equal((await success).error, null);
  const before = await fetch(`${url}/api/snapshot`).then(res => res.json());
  const rejected = new Promise(resolve => {
    const listen = raw => {
      const message = JSON.parse(String(raw));
      if (message.type === 'error') { ws.off('message', listen); resolve(message); }
    };
    ws.on('message', listen);
  });
  ws.send(JSON.stringify({ type: 'start', task: 'Read missing image', attachments: [{ kind: 'image', name: 'missing-image.png', path: '/missing-codex-viewer-image.png' }] }));
  assert.match((await rejected).message, /missing-image\.png/);
  const after = await fetch(`${url}/api/snapshot`).then(res => res.json());
  assert.equal(after.runId, before.runId);
  assert.equal(after.events.findLast(event => event.type === 'session.start_failed').runId, null);
  assert.equal(conversationFailure(after.events, before.runId), null, 'Rejected next submission must not fail the previous successful turn');
});

test('running tasks reject replacement, can be stopped and allow a subsequent run', { timeout: 10000 }, async (t) => {
  const app = await startServer({ port: 0, options: { proxy: false } });
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const clients = [];
  t.after(async () => {
    for (const ws of clients) ws.terminate();
    app.stopRunner();
    app.closeSockets();
    await app.stopProxy();
    await new Promise((resolve) => app.server.close(resolve));
  });
  async function connect() {
    const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws/terminal');
    clients.push(ws);
    await once(ws, 'open');
    return ws;
  }
  function waitFor(ws, type) {
    return new Promise((resolve) => {
      const listener = (data) => {
        const message = JSON.parse(String(data));
        if (message.type !== type) return;
        ws.off('message', listener);
        resolve(message);
      };
      ws.on('message', listener);
    });
  }
  const first = await connect();
  const second = await connect();
  const started = waitFor(first, 'started');
  first.send(JSON.stringify({ type: 'start', command: 'sleep 5' }));
  const run = await started;
  assert.equal(run.status.state, 'running');
  for (const stale of [{runId:run.runId-1},{submission_id:'different-submission'}]) {
    const denied = waitFor(second,'error');
    second.send(JSON.stringify({type:'stop',...stale}));
    assert.equal((await denied).code,'STALE_RUN');
  }
  const rejected = waitFor(second, 'error');
  second.send(JSON.stringify({ type: 'start', command: 'echo replaced' }));
  assert.equal((await rejected).code, 'RUN_IN_PROGRESS');
  const snapshot = await fetch(`${url}/api/snapshot`).then((res) => res.json());
  assert.equal(snapshot.runId, run.runId);
  assert.equal(snapshot.status.pid, run.status.pid);
  assert.equal(snapshot.status.command, 'sleep 5');
  assert.equal(snapshot.events.filter((event) => event.type === 'session.request').length, 1);
  const stopped = waitFor(first, 'stopped');
  const exited = new Promise((resolve) => {
    first.on('message', (data) => {
      const message = JSON.parse(String(data));
      if (message.type === 'status' && message.status.state !== 'running') resolve(message);
    });
  });
  first.send(JSON.stringify({ type: 'stop' }));
  assert.equal((await stopped).stopped, true);
  assert.notEqual((await exited).status.state, 'running');
  const nextStarted = waitFor(first, 'started');
  first.send(JSON.stringify({ type: 'start', command: 'sleep 1' }));
  assert.equal((await nextStarted).runId, run.runId + 1);
});
