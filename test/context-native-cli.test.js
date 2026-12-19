import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { DirectBackendProxy } from '../src/live/direct-proxy.js';
import { deriveModelTraceEvents } from '../src/live-server.js';
import { inspectRequestContext } from '../public/context-inspector.js';

const cli = process.env.CONTEXT_NATIVE_CLI;

test('native built-in provider uses the viewer override without a custom model provider', { skip: !cli, timeout: 30000 }, async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-builtin-'));
  const events = [];
  const received = [];
  let seq = 0;
  const upstream = http.createServer((_req, res) => { res.writeHead(404); res.end(); });
  const sockets = new WebSocketServer({ server: upstream });
  sockets.on('connection', (socket, req) => socket.on('message', bytes => {
    const input = JSON.parse(bytes.toString());
    received.push({ url: req.url, input });
    const item = { type: 'message', id: 'msg_fixture', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: 'Fixture complete.', annotations: [] }] };
    const response = { id: 'resp_' + received.length, model: input.model, status: 'completed',
      output: input.generate === false ? [] : [item], usage: { input_tokens: 30, output_tokens: 3, total_tokens: 33 } };
    const send = event => socket.send(JSON.stringify(event));
    send({ type: 'response.created', response: { ...response, status: 'in_progress', output: [] } });
    if (response.output.length) {
      send({ type: 'response.output_item.added', output_index: 0, item });
      send({ type: 'response.output_item.done', output_index: 0, item });
    }
    send({ type: 'response.completed', response });
  }));
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const origin = 'http://127.0.0.1:' + upstream.address().port;
  const proxy = new DirectBackendProxy({ port: 0, openAiOrigin: origin, chatgptOrigin: origin,
    onEvent: event => events.push(event, ...deriveModelTraceEvents(event, { runId: event.runId, nextSeq: () => ++seq })) });
  t.after(async () => {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    await proxy.stop();
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
    await fs.rm(home, { recursive: true, force: true });
  });
  await proxy.start();
  const child = spawn(cli, ['-c', 'openai_base_url="' + proxy.baseUrl() + '/_cv/7"', 'exec', '--json',
    '--skip-git-repo-check', '--ignore-user-config', '-c', 'features.plugins=false', '-c', 'approval_policy="never"',
    '-c', 'sandbox_mode="read-only"', '-m', 'gpt-5.4', '--', 'Say fixture complete.'], {
    cwd: home, timeout: 18000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: home, CODEX_API_KEY: 'fixture-only',
      OPENAI_API_KEY: 'fixture-only', NO_PROXY: '127.0.0.1,localhost', HTTPS_PROXY: 'http://127.0.0.1:1' }
  });
  let stdout = '', stderr = '';
  child.stdout.on('data', bytes => { stdout += bytes; });
  child.stderr.on('data', bytes => { stderr += bytes; });
  const [code] = await once(child, 'close');
  assert.equal(code, 0, 'Requests: ' + received.length + ' ' + stderr.slice(-500) + stdout.slice(-500));
  assert.match(stdout, /Fixture complete/);
  const requests = events.filter(e => e.type === 'model.request');
  assert.ok(requests.some(e => e.payload.request_body.generate !== false));
  assert.equal(requests.length, received.length);
  for (const [index, request] of requests.entries()) {
    assert.equal(request.runId, 7);
    assert.equal(received[index].url, '/backend-api/codex/responses');
    assert.deepEqual(inspectRequestContext(events, request.id).body, received[index].input);
  }
  t.diagnostic('Built-in provider: verified JSON for ' + requests.length + ' WebSocket request(s).');
});

for (const compact of [false, true]) test(`real native CLI, isolated local model: two turns with ${compact ? 'native auto-compaction' : 'tool results'} cross the proxy unchanged`, { skip: !cli, timeout: 120000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-real-cli-'));
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'project');
  await fs.mkdir(home); await fs.mkdir(workspace);
  const captured = [];
  const received = [];
  let seq = 0;
  let run = 1;
  let fixtureError = null;
  let generation = 0;
  const upstream = http.createServer(async (req, res) => {
    try {
      if (!req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      const body = JSON.parse(raw);
      const remoteCompact = body.input?.some(item => item.type === 'compaction_trigger');
      const localCompact = body.input?.some(item => item.role === 'user' && JSON.stringify(item.content).includes('FIXTURE_COMPACTION_REQUEST'));
      const compaction = remoteCompact || localCompact;
      if (!compaction) generation++;
      received.push({ raw, body, run, compaction });
      const index = received.length;
      const tools = (body.tools || []).flatMap(tool => tool.type === 'namespace' ? tool.tools : [tool]);
      const shell = tools.find(tool => tool.name === 'exec_command') || tools.find(tool => tool.name === 'shell_command');
      if (!compaction) assert.ok(shell, `No native shell tool in ${tools.map(tool => tool.name).join(', ')}`);
      const output = remoteCompact ? [{ type: 'compaction', encrypted_content: 'native-fixture-summary' }]
        : localCompact ? [{ type: 'message', id: `summary-${index}`, role: 'assistant', content: [{ type: 'output_text', text: 'native-fixture-summary: the first probe completed.' }] }]
        : generation % 2 === 1
        ? [{ type: 'function_call', id: `fc_fixture_${index}`, call_id: `call_fixture_${index}`, name: shell.name,
          arguments: JSON.stringify(shell.name === 'exec_command' ? { cmd: `printf 'native-context-probe-${run}'`, max_output_tokens: 1000 } : { command: `printf 'native-context-probe-${run}'` }) }]
        : [{ type: 'message', id: `msg_fixture_${index}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: `Fixture turn ${run} complete.`, annotations: [] }] }];
      const inputTokens = compact && !compaction && generation === 2 ? 150000 : 100;
      const response = { id: `resp_fixture_${index}`, object: 'response', created_at: 1, model: body.model, status: 'completed', output,
        usage: { input_tokens: inputTokens, output_tokens: 10, total_tokens: inputTokens + 10 } };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const send = value => res.write(`data: ${JSON.stringify(value)}\n\n`);
      send({ type: 'response.created', response: { ...response, status: 'in_progress', output: [] } });
      for (const [output_index, item] of output.entries()) {
        send({ type: 'response.output_item.added', output_index, item });
        send({ type: 'response.output_item.done', output_index, item });
      }
      send({ type: 'response.completed', response }); res.end();
    } catch (error) { fixtureError = error; res.writeHead(500); res.end(String(error)); }
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  const proxy = new DirectBackendProxy({ port: 0, openAiOrigin: origin, chatgptOrigin: origin, getRunId: () => run,
    onEvent: event => { captured.push(event); captured.push(...deriveModelTraceEvents(event, { runId: event.runId, nextSeq: () => ++seq })); } });
  await proxy.start();
  const children = new Set();
  t.after(async () => {
    for (const child of children) child.kill('SIGTERM');
    await proxy.stop(); upstream.closeAllConnections(); await new Promise(resolve => upstream.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  async function execute(thread) {
    const args = ['exec', ...(thread ? ['resume', thread] : []), '--json', '--skip-git-repo-check', '--ignore-user-config',
      '-c', 'model_provider="fixture"', '-c', `model_providers.fixture={name="local simulation",base_url="${proxy.baseUrl()}/v1",wire_api="responses",requires_openai_auth=false,request_max_retries=0,stream_max_retries=0}`,
      '-c', 'features.plugins=false',
      ...(compact ? ['-c', 'model_auto_compact_token_limit=100000', '-c', 'compact_prompt="FIXTURE_COMPACTION_REQUEST"'] : []),
      '-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"', '-m', 'gpt-5.4',
      `Run the harmless native-context-probe-${run} command supplied by the local test model, then report its output.`];
    const child = spawn(cli, args, { cwd: workspace, env: { ...process.env, CODEX_HOME: home, OPENAI_API_KEY: 'local-fixture-not-a-secret', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    let stdout = ''; let stderr = '';
    child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
    const timeout = setTimeout(() => child.kill('SIGTERM'), 45000);
    const [code] = await once(child, 'close'); clearTimeout(timeout); children.delete(child);
    assert.equal(fixtureError, null, fixtureError?.message);
    assert.equal(code, 0, `CLI failed (${received.length} upstream requests, ${captured.length} captured events): ${stderr}\n${stdout}\n${JSON.stringify(captured.filter(e => e.type === 'network.error').map(e => e.summary))}`);
    return stdout.trim().split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  }
  const first = await execute();
  const thread = first.find(e => e.type === 'thread.started')?.thread_id;
  assert.ok(thread);
  run = 2;
  const second = await execute(thread);
  assert.equal(second.find(e => e.type === 'thread.started')?.thread_id, thread);
  const generations = received.filter(call => !call.compaction);
  assert.equal(generations.length, 4, 'Two generation calls per native user turn');
  const requests = captured.filter(e => e.type === 'model.request');
  assert.equal(requests.length, received.length);
  for (const [index, event] of requests.entries()) {
    const context = inspectRequestContext(captured, event.id, { scope: 'linked' });
    assert.deepEqual(context.chain.issues, []);
    assert.deepEqual(context.body, received[index].body, `Raw call ${index + 1}`);
    assert.deepEqual(context.input, received[index].body.input, `Full call ${index + 1}`);
  }
  assert.ok(generations[1].body.input.some(item => item.type === 'function_call_output' && JSON.stringify(item.output).includes('native-context-probe-1')));
  assert.ok(generations[3].body.input.some(item => item.type === 'function_call_output' && JSON.stringify(item.output).includes('native-context-probe-2')));
  if (compact) {
    assert.equal(received.filter(call => call.compaction).length, 1, 'Native CLI actually requested compaction');
    assert.ok(JSON.stringify(generations[2].body.input).includes('native-fixture-summary'));
    assert.ok(!generations[2].body.input.some(item => item.call_id === 'call_fixture_1'), 'Discarded pre-compaction tool history was not replayed');
    const event = requests[received.indexOf(generations[2])];
    const context = inspectRequestContext(captured, event.id, { scope: 'linked' });
    assert.equal(context.chain.ancestry.length, 1, 'Post-compaction request establishes its own baseline');
  } else assert.ok(generations[2].body.input.some(item => item.call_id === 'call_fixture_1'), 'Resume retained the first turn tool history');
  t.diagnostic(`Verified native CLI: 2 user turns, ${requests.length} model requests, 2 actual harmless shell tool results${compact ? ', native auto-compaction replaced history' : ''}.`);
});
