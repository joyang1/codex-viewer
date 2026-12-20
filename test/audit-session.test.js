import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { startServer } from '../src/live-server.js';
import { TerminalSession } from '../src/live/terminal-session.js';
import { pendingSnapshot } from '../public/run-controls.js';
import { countEvidenceDrops } from '../public/capture-retention.js';
import { conversationFailure } from '../public/conversation-outcome.js';

const thread = '01234567-89ab-cdef-0123-456789abcdef';

async function runner(t) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-audit-cli-'));
  const bin = path.join(cwd, 'codex');
  await fs.writeFile(
    bin,
    '#!/usr/bin/env node\n' +
      [
        'const task = process.argv.at(-1);',
        'const write = e => JSON.stringify(e) + "\\n";',
        'const first = {type:"thread.started",thread_id:task === "wrong" ? "bbbbbbbb-89ab-cdef-0123-456789abcdef" : "' +
          thread +
          '"};',
        'const text = task === "wrong" ? "not-this-reply" : "hello";',
        'const ok = write({type:"item.completed", item:{type:"agent_message",text}}) + write({type:"turn.completed"});',
        'const fail = JSON.stringify({type:"turn.failed", error:{message:"rejected turn"}});',
        'process.stdout.write(write(first) + (task === "failed" ? fail : ok));'
      ].join('\n'),
    { mode: 0o700 }
  );
  const app = await startServer({ port: 0, options: { runner: 'exec', proxy: false, codexBin: bin, codexHome: cwd, workdir: cwd } });
  const url = 'http://127.0.0.1:' + app.server.address().port;
  const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws/terminal?delivery=compact');
  const messages = [];
  ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
  t.after(async () => {
    ws.terminate();
    app.stopRunner();
    app.closeSockets();
    await app.stopProxy();
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(cwd, { recursive: true, force: true });
  });
  await once(ws, 'open');
  const send = (payload, type) =>
    new Promise((resolve) => {
      const listener = (raw) => {
        const message = JSON.parse(String(raw));
        if (message.type !== type || (type === 'status' && message.status.state === 'running')) return;
        ws.off('message', listener);
        resolve(message);
      };
      ws.on('message', listener);
      ws.send(JSON.stringify(payload));
    });
  return { messages, send, snapshot: () => fetch(url + '/api/snapshot').then((r) => r.json()), cwd };
}

test(
  'a mismatched native thread aborts without attaching its events or reporting user cancellation',
  { timeout: 10000 },
  async (t) => {
    const { messages, send, snapshot } = await runner(t);
    const { status } = await send({ type: 'start', task: 'wrong', thread_id: thread }, 'status');
    assert.equal(status.state, 'failed');
    assert.equal(status.outcome, 'failed');
    assert.match(status.error, /thread ID/);
    const first = await snapshot();
    assert.equal(first.native_session.thread_id, thread);
    assert.deepEqual(first.events.filter((e) => e.type === 'session.failed').length, 1);
    assert.ok(
      !first.events.some((e) =>
        ['thread.started', 'session.completed', 'session.stopped', 'item.completed'].includes(e.type)
      )
    );
    assert.ok(!JSON.stringify(messages).includes('not-this-reply'));
    const next = await send({ type: 'start', task: 'ok', thread_id: thread }, 'status');
    assert.equal(next.status.outcome, 'completed');
    assert.equal(conversationFailure((await snapshot()).events, next.runId, next.status), null);
  }
);

test('a final unterminated native turn failure overrides a clean process exit', { timeout: 10000 }, async (t) => {
  const { send, snapshot } = await runner(t);
  const { status, runId } = await send({ type: 'start', task: 'failed' }, 'status');
  assert.equal(status.outcome, 'failed');
  assert.equal(status.exitCode, 0);
  const { events } = await snapshot();
  assert.equal(conversationFailure(events, runId, status).message, 'rejected turn');
  assert.ok(!events.some((e) => e.type === 'session.completed'));
});

test(
  'blocked starts have no started acknowledgement, duplicate submissions and stale input are rejected',
  { timeout: 10000 },
  async (t) => {
    const { send, snapshot, messages, cwd } = await runner(t);
    const blocked = await send({ type: 'start', task: 'invalid', cwd: path.join(cwd, '目录') }, 'status');
    assert.equal(blocked.status.state, 'failed');
    assert.ok(!(await snapshot()).events.some((e) => e.type === 'session.started'));
    const start = { type: 'start', task: 'ok', submission_id: 'once' };
    const done = await send(start, 'status');
    assert.equal(done.status.outcome, 'completed');
    assert.equal((await send(start, 'error')).code, 'DUPLICATE_SUBMISSION');
    const stale = await send({ type: 'input', data: 'wrong', runId: blocked.runId }, 'error');
    assert.equal(stale.code, 'STALE_RUN');
    assert.equal(stale.action, 'input');
    assert.equal((await snapshot()).runId, done.runId);
    assert.equal(messages.filter((m) => m.type === 'started').length, 1);
  }
);

test('pipe output decodes split Unicode and failed spawns produce one terminal result', { timeout: 5000 }, async () => {
  const output = [],
    results = [];
  const session = new TerminalSession({
    onOutput: (chunk) => output.push(chunk.data),
    onStatus: (s) => {
      if (s.state !== 'running') results.push(s);
    }
  });
  session.status.state = 'running';
  session.attachPipe(0, {
    file: process.execPath,
    args: [
      '-e',
      'const b=Buffer.from("你好"); process.stdout.write(b.subarray(0,1)); setTimeout(()=>process.stdout.write(b.subarray(1)),30)'
    ]
  });
  session.pipeProcess.stdin.end();
  assert.equal(session.write('late input'), false);
  await once(session.pipeProcess, 'close');
  assert.equal(output.join(''), '你好');
  session.finishRun(0, { exitCode: 2 });
  assert.equal(results.length, 1);
  const bad = new TerminalSession({ onStatus: (s) => results.push(s) });
  bad.status.state = 'running';
  bad.attachPipe(0, { file: path.join(os.tmpdir(), 'codex-viewer-nonexistent-executable'), args: [] });
  await new Promise((resolve) => bad.pipeProcess.once('close', resolve));
  assert.equal(results.length, 2);
  assert.equal(results[1].outcome, 'failed');
  assert.match(results[1].error, /ENOENT/);
});

test('stop escalation is bounded, does not repeat, and is cancelled when the process exits', async () => {
  const signals = [];
  const session = new TerminalSession({ stopGraceMs: 10 });
  session.pipeProcess = { kill: (s) => signals.push(s) };
  assert.equal(session.stop(), true);
  assert.equal(session.stop(), false);
  await wait(40);
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
  session.finishRun(0, { signal: 'SIGKILL' });
  assert.equal(session.status.outcome, 'stopped');
  const quick = new TerminalSession({ stopGraceMs: 10 });
  quick.pipeProcess = { kill: (s) => signals.push(s) };
  quick.stop();
  quick.finishRun(0, { signal: 'SIGTERM' });
  await wait(40);
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL', 'SIGTERM']);
});

test('reconnect prefers a recorded user stop over a late CLI completion', () => {
  const events = [
    { runId: 1, type: 'session.request', payload: { submission_id: 'one' } },
    { runId: 1, type: 'session.stopped', payload: { stopped: true } },
    { runId: 1, type: 'turn.completed' }
  ];
  assert.equal(pendingSnapshot({ submission_id: 'one' }, { runId: 2, events }).status.outcome, 'stopped');
});

test('a restarted server cannot claim a pending turn by reusing the run number', () => {
  const pending = { submission_id: 'old', run_id: 1, accepted: true };
  const snapshot = {
    runId: 1,
    status: { state: 'running' },
    events: [{ type: 'session.request', runId: 1, payload: { submission_id: 'new' } }]
  };
  assert.deepEqual(pendingSnapshot(pending, snapshot), {
    runId: null,
    status: { state: 'exited', outcome: 'interrupted' }
  });
  assert.equal(conversationFailure([{ runId: null, type: 'session.start_failed' }], null), null);
});

test('an earlier retry failure is not revived on reload after success or interruption', () => {
  const failure = { type: 'turn.failed', runId: 4, payload: { error: 'old' } };
  for (const type of ['turn.completed', 'session.completed', 'session.stopped', 'session.interrupted']) {
    assert.equal(conversationFailure([failure, { type, runId: 4 }], 4), null);
  }
});

test('discarding a redundant success is not counted as missing context', () => {
  const end = { type: 'session.completed', runId: 1 };
  const turn = { type: 'turn.completed', runId: 1 };
  assert.equal(countEvidenceDrops([end], [turn]), 0);
  assert.equal(countEvidenceDrops([end], [{ ...turn, runId: 2 }]), 1);
  assert.equal(countEvidenceDrops([end], [turn, { type: 'turn.failed', runId: 1 }]), 1);
});
