import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { startServer } from '../src/live-server.js';

// The fixture logs the actual stdio messages received, including across
// restarts. No model, remote account or real Codex configuration is used.
function fixture() {
  const { appendFileSync } = require('node:fs');
  const { randomUUID } = require('node:crypto');
  let batch;
  const send = message => batch ? batch.push(JSON.stringify(message)) : console.log(JSON.stringify(message));
  let turn;
  const event = (method, params) => send({ method, params: { ...turn, ...params } });
  function complete(text) {
    event('item/completed', { item: { id: 'reply', type: 'agentMessage', text } });
    event('turn/completed', { turn: { id: turn.turnId, status: 'completed' } });
  }
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    appendFileSync('rpc.jsonl', line + '\n');
    const { method, params, id, result } = JSON.parse(line);
    const reply = result => send({ id, result });
    if (method === 'initialize') return reply({});
    if (method === 'thread/start') return reply({ thread: { id: randomUUID() } });
    if (method === 'thread/resume') {
      const wrong = params.threadId.startsWith('ffffffff-');
      return reply({ thread: { id: wrong ? randomUUID() : params.threadId } });
    }
    if (method === 'turn/interrupt') {
      reply({});
      return event('turn/completed', { turn: { id: params.turnId, status: 'interrupted' } });
    }
    if (id === 'approval') return complete(result.decision);
    if (method !== 'turn/start') return;
    if (turn) complete('stale');
    turn = { threadId: params.threadId, turnId: randomUUID() };
    const text = params.input.at(-1).text;
    if (text === 'unload') batch = [];
    event('item/agentMessage/delta', { itemId: 'reply', delta: 'streaming' });
    reply({ turn: { id: turn.turnId, status: 'inProgress' } });
    event('item/completed', { threadId: randomUUID(), item: { type: 'agentMessage', text: 'foreign' } });
    if (text === 'crash') return process.exit(3);
    if (text === 'hold') return;
    if (text === 'approve') return send({ id: 'approval', method: 'item/commandExecution/requestApproval',
      params: { ...turn, itemId: 'cmd', command: 'pwd', cwd: params.cwd } });
    if (text === 'fail') return event('turn/completed', { turn: { id: turn.turnId, status: 'failed', error: { message: 'fixture failure' } } });
    complete(text);
    if (text === 'unload') {
      event('thread/closed', {});
      console.log(batch.join('\n'));
      batch = null;
    }
  });
}

async function setup(t) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-app-server-'));
  const bin = path.join(cwd, 'codex');
  await fs.writeFile(bin, '#!/usr/bin/env node\n(' + fixture.toString() + ')();\n', { mode: 0o700 });
  const app = await startServer({ port: 0, options: { proxy: false, codexBin: bin, codexHome: cwd, workdir: cwd } });
  const url = 'http://127.0.0.1:' + app.server.address().port;
  const api = async name => (await fetch(url + '/api/' + name)).json();
  const logs = async () => (await fs.readFile(path.join(cwd, 'rpc.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  let socket;
  t.after(async () => {
    socket?.terminate();
    app.closeSockets();
    await app.stopProxy();
    await new Promise(resolve => app.server.close(resolve));
    await fs.rm(cwd, { recursive: true, force: true });
  });
  function wait(type, match = () => true) {
    return new Promise(resolve => {
      const listener = data => {
        const message = JSON.parse(data);
        if (message.type !== type || !match(message)) return;
        socket.off('message', listener);
        resolve(message);
      };
      socket.on('message', listener);
    });
  }
  function connect() {
    socket?.terminate();
    socket = new WebSocket(url.replace('http:', 'ws:') + '/ws/terminal');
    return wait('snapshot');
  }
  const send = message => socket.send(JSON.stringify(message));
  const done = () => wait('status', m => m.status.state !== 'running');
  async function run(task, thread_id, extra = {}) {
    const end = done();
    send({ type: 'start', task, thread_id, ...extra });
    await end;
    return api('snapshot');
  }
  await connect();
  return { api, logs, send, wait, done, run, connect, cwd, app };
}

test('one lazy app-server handles new threads, switching back, and unload without replay', { timeout: 10000 }, async t => {
  const { api, logs, run, wait, cwd, app } = await setup(t);
  assert.equal((await api('status')).app_server.running, false);
  const delta = wait('app.delta');
  const a = await run('first');
  assert.equal((await delta).delta, 'streaming');
  const thread = a.native_session.thread_id;
  const b = await run('new');
  assert.notEqual(b.native_session.thread_id, thread);
  assert.deepEqual((await api('status')).app_server, { running: true, pid: a.status.pid, loaded_threads: 2 });
  const c = await run('unload', thread, { model: 'local-model' });
  assert.equal(c.status.outcome, 'completed');
  assert.equal(c.native_session.thread_id, thread);
  const d = await run('next', thread);
  assert.equal(d.status.pid, a.status.pid);
  assert.deepEqual(d.events.filter(e => e.type === 'item.completed').map(e => e.item.text), ['first', 'new', 'unload', 'next']);
  const requests = await logs();
  assert.deepEqual(requests.map(r => r.method), ['initialize', 'initialized', 'thread/start', 'turn/start',
    'thread/start', 'turn/start', 'turn/start', 'thread/resume', 'turn/start']);
  assert.deepEqual(requests[6].params, { threadId: thread, cwd, model: 'local-model',
    input: [{ type: 'text', text: 'unload', text_elements: [] }] });
  assert.equal(requests[7].params.threadId, thread);
  await app.stopProxy();
  assert.equal((await api('status')).app_server.running, false);
  assert.throws(() => process.kill(a.status.pid, 0), { code: 'ESRCH' });
});

test('approval survives reconnect; only the pending decision is accepted, stop interrupts one turn', { timeout: 10000 }, async t => {
  const { api, logs, send, wait, done, run, connect } = await setup(t);
  const approval = wait('app.approval', m => m.approval);
  send({ type: 'start', task: 'approve', submission_id: 'one' });
  const { token, details, runId } = (await approval).approval;
  assert.equal(details, 'pwd');
  const reconnected = await connect();
  assert.equal(reconnected.approval.token, token);
  assert.deepEqual(reconnected.partialReply, { runId, itemId: 'reply', text: 'streaming' });
  const thread_id = reconnected.native_session.thread_id;
  const err = wait('error');
  send({ type: 'app.approval', runId, token: 'wrong', decision: 'accept' });
  assert.equal((await err).action, 'app.approval');
  assert.ok(!(await logs()).some(r => r.id === 'approval'));
  const approved = done();
  send({ type: 'app.approval', runId, token, decision: 'decline' });
  await approved;
  assert.equal((await api('snapshot')).events.find(e => e.type === 'item.completed').item.text, 'decline');
  const delta = wait('app.delta');
  send({ type: 'start', task: 'hold', thread_id });
  const stopped = done();
  send({ type: 'stop', runId: (await delta).runId });
  assert.equal((await stopped).status.outcome, 'stopped');
  const next = await run('next', thread_id);
  assert.equal(next.status.pid, reconnected.status.pid);
  assert.equal(next.status.outcome, 'completed');
  const rpc = await logs();
  assert.equal(rpc.filter(r => r.method === 'turn/interrupt').length, 1);
  assert.equal(rpc.filter(r => r.method === 'turn/start').length, 3);
  assert.equal(rpc.find(r => r.method === 'turn/interrupt').params.threadId, thread_id);
});

test('a failed turn is not replayed; a dead child is replaced only on the next explicit start', { timeout: 10000 }, async t => {
  const { api, logs, run } = await setup(t);
  const a = await run('fail');
  assert.equal(a.status.error, 'fixture failure');
  const thread = a.native_session.thread_id;
  const crash = await run('crash', thread);
  assert.equal(crash.status.state, 'failed');
  assert.equal(crash.status.pid, a.status.pid);
  assert.equal((await api('status')).app_server.running, false);
  const next = await run('next', thread);
  assert.notEqual(next.status.pid, crash.status.pid);
  assert.equal(next.status.outcome, 'completed');
  assert.equal(next.status.error, null);
  const wrong = await run('never send', 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  assert.match(wrong.status.error, /different or invalid thread/);
  const rpc = await logs();
  assert.deepEqual(rpc.filter(r => r.method === 'turn/start').map(r => r.params.input[0].text), ['fail', 'crash', 'next']);
  assert.equal(rpc.filter(r => r.method === 'initialize').length, 2);
  assert.equal(rpc.find(r => r.method === 'thread/resume').params.threadId, thread);
});
