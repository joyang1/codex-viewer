import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, readFile, stat, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { WebSocket, WebSocketServer } from 'ws';
import { startServer, deriveModelTraceEvents } from '../src/live-server.js';
import {
  DirectBackendProxy,
  resolveProxyTarget,
  summarizeProxyError,
  injectCodexBaseUrl
} from '../src/live/direct-proxy.js';
import { resolveProxyUrl } from '../src/live/proxy/utils.js';
import { openCaptureStore } from '../src/live/capture-store.js';
import { createCaptureBuffer } from '../src/live/capture-buffer.js';
import { accumulateCodexStats, defaultCodexStats } from '../src/live/codex-events.js';
import { createExchangeTracker } from '../src/live/proxy/ws-relay.js';
import { latestFailure, compactDiagnostic } from '../public/live-events.js';
import { conversationFailure } from '../public/conversation-outcome.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { TerminalSession } from '../src/live/terminal-session.js';

async function temp(t) {
  const root = await mkdtemp(join(tmpdir(), 'cv-reliability-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function localProxy(t, server, options = {}) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = (server instanceof https.Server ? 'https' : 'http') + '://127.0.0.1:' + server.address().port;
  const events = [],
    statuses = [];
  const proxy = new DirectBackendProxy({
    port: 0,
    chatgptOrigin: origin,
    openAiOrigin: origin,
    onEvent: (e) => events.push(e),
    onUpstreamStatus: (s) => statuses.push(s),
    ...options
  });
  t.after(async () => {
    await proxy.stop();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  await proxy.start();
  return { proxy, events, statuses, url: proxy.baseUrl() };
}

test('tagged inference URL keeps the original ChatGPT catalog/MCP config and maps the catalog path', () => {
  const cmd = injectCodexBaseUrl('codex exec --json hi', 'http://localhost:1234/_cv/42', { inferenceOnly: true });
  assert.match(cmd, /openai_base_url=.*_cv\/42/);
  assert.doesNotMatch(cmd, /chatgpt_base_url/);
  assert.equal(
    resolveProxyTarget('/_cv/42/models?client_version=1').url,
    'https://chatgpt.com/backend-api/codex/models?client_version=1'
  );
  assert.equal(resolveProxyTarget('/models?client_version=1').origin, 'https://chatgpt.com');
  assert.equal(resolveProxyTarget('/_cv/42/responses/compact').path, '/backend-api/codex/responses/compact');
  assert.equal(
    resolveProxyTarget('/_cv/42/responses', { headers: { authorization: 'Bearer sk-fixture' } }).url,
    'https://api.openai.com/v1/responses'
  );
  assert.equal(resolveProxyTarget('/v1/models').url, 'https://api.openai.com/v1/models');
});

test('proxy selection honors no_proxy with boundary, port, WS protocol and loopback', (t) => {
  const env = {
    https_proxy: 'http://localhost:9898',
    http_proxy: 'http://localhost:9899',
    no_proxy: '.example.test:443'
  };
  for (const [name, value] of Object.entries(env)) {
    const orig = process.env[name];
    t.after(() => {
      if (orig == null) delete process.env[name];
      else process.env[name] = orig;
    });
    process.env[name] = value;
  }
  assert.equal(resolveProxyUrl('wss://sub.example.test/x'), null);
  assert.equal(resolveProxyUrl('https://badexample.test/x'), env.https_proxy);
  assert.equal(resolveProxyUrl('http://sub.example.test/x'), env.http_proxy);
  assert.equal(resolveProxyUrl('https://127.0.0.1/x'), null);
});

test('untrusted TLS fails once with actionable non-retryable response, not 502', { timeout: 15000 }, async (t) => {
  const detail = summarizeProxyError({ code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }, 'https://example.test');
  assert.equal(detail.retryable, false);
  assert.match(detail.summary, /NODE_EXTRA_CA_CERTS/);
  const root = await temp(t);
  const key = join(root, 'key.pem'),
    cert = join(root, 'cert.pem');
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-keyout',
        key,
        '-out',
        cert
      ],
      { stdio: 'ignore' }
    );
  } catch (e) {
    if (e.code === 'ENOENT') return t.skip('No openssl');
    throw e;
  }
  const server = https.createServer({ key: await readFile(key), cert: await readFile(cert) });
  const { events, url } = await localProxy(t, server);
  const res = await fetch(url + '/responses', { method: 'POST', body: '{}' });
  assert.equal(res.status, 400);
  const error = (await res.json()).error;
  assert.match(error.code, /CERT|ISSUER|SIGNATURE/);
  assert.equal(error.retryable, false);
  assert.equal(events.filter((e) => e.type === 'network.error').length, 1);
  const saved = process.env.CODEX_CA_CERTIFICATE;
  t.after(() => {
    if (saved === undefined) delete process.env.CODEX_CA_CERTIFICATE;
    else process.env.CODEX_CA_CERTIFICATE = saved;
  });
  process.env.CODEX_CA_CERTIFICATE = cert;
  const { upstreamTls } = await import('../src/live/proxy/trust.js');
  server.on('request', (_req, res) => res.end('trusted'));
  const { port } = server.address();
  const trusted = await new Promise((resolve, reject) => {
    https
      .get({ hostname: '127.0.0.1', servername: 'localhost', port, ...upstreamTls() }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
      .on('error', reject);
  });
  assert.equal(trusted, 200);
});

test('HTTP side traffic is passed through but not retained; upstream failures and successful retries update health', async (t) => {
  let route;
  const server = http.createServer((req, res) => {
    route = req.url;
    res.writeHead(req.url.includes('fail') ? 403 : 200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  const { url, events, statuses } = await localProxy(t, server);
  await (await fetch(url + '/_cv/7/models?client_version=1')).text();
  assert.equal(route, '/backend-api/codex/models?client_version=1');
  assert.equal(events.length, 0);
  for (const path of ['/responses?fail=1', '/responses']) await (await fetch(url + '/_cv/7' + path)).text();
  assert.deepEqual(
    statuses.map((s) => s.state),
    ['error', 'ok']
  );
  assert.ok(events.every((e) => e.runId === 7));
  assert.equal(events.length, 4);
});

test(
  'WS handshake reconnects once before send; unanswered generation times out, closes once and is not replayed',
  { timeout: 8000 },
  async (t) => {
    const server = http.createServer();
    const wsServer = new WebSocketServer({ noServer: true });
    let attempts = 0,
      received = 0;
    server.on('upgrade', (req, socket, head) => {
      if (++attempts === 1) return socket.destroy();
      wsServer.handleUpgrade(req, socket, head, (ws) => ws.on('message', () => received++));
    });
    const { url, events, proxy } = await localProxy(t, server, { responseTimeoutMs: 130 });
    const client = new WebSocket(url.replace('http:', 'ws:') + '/_cv/5/responses');
    await once(client, 'open');
    const closed = once(client, 'close');
    client.send('{"type":"response.create","input":[]}');
    assert.equal((await closed)[0], 1011);
    assert.equal(received, 1);
    assert.equal(attempts, 2);
    assert.equal(events.filter((e) => e.type === 'network.ws.error' && e.error_code === 'ETIMEDOUT').length, 1);
    assert.equal(events.filter((e) => e.type === 'network.ws.close').length, 1);
    assert.equal(proxy.relays.size, 0);
    wsServer.close();
  }
);

test(
  'a second generation on the same WebSocket gets its own timeout after a successful response',
  { timeout: 5000 },
  async (t) => {
    const server = http.createServer();
    const wss = new WebSocketServer({ server });
    wss.on('connection', (ws) =>
      ws.once('message', () => ws.send('{"type":"response.completed","response":{"id":"one"}}'))
    );
    const { url, events } = await localProxy(t, server, { responseTimeoutMs: 150 });
    const client = new WebSocket(url.replace('http:', 'ws:') + '/responses');
    await once(client, 'open');
    client.send('{"type":"response.create"}');
    await once(client, 'message');
    client.send('{"type":"response.create"}');
    await once(client, 'close');
    const sent = events.filter((e) => e.direction === 'client_to_server');
    assert.equal(sent.length, 2);
    assert.notEqual(sent[0].request_id, sent[1].request_id);
    assert.equal(events.find((e) => e.error_code === 'ETIMEDOUT').request_id, sent[1].request_id);
    wss.close();
  }
);

test('one socket: delayed response from another turn keeps its request, thread and run identity', () => {
  const tracker = createExchangeTracker('socket');
  const a = tracker.track({ type: 'response.create', client_metadata: { thread_id: 'a', turn_id: 'a1' } }, true);
  tracker.track({ type: 'response.created', response: { id: 'ra' } }, false);
  const b = tracker.track({ type: 'response.create', client_metadata: { thread_id: 'b', turn_id: 'b2' } }, true);
  tracker.track({ type: 'response.created', response: { id: 'rb' } }, false);
  assert.notEqual(a.request_id, b.request_id);
  assert.equal(tracker.track({ type: 'response.completed', response: { id: 'rb' } }, false).turn_id, 'b2');
  assert.equal(tracker.track({ type: 'response.output_text.delta', response_id: 'rb' }, false).thread_id, 'b');
  assert.equal(tracker.track({ type: 'response.completed', response: { id: 'ra' } }, false).thread_id, 'a');
  assert.equal(tracker.pending.length, 0);
});

test('SSE and WS usage count only one final response, with CLI fallback and cached input details', () => {
  const usage = { input_tokens: 50, output_tokens: 6, input_tokens_details: { cached_tokens: 42 } };
  const request = (key, body) => ({
    type: 'model.request',
    runId: 3,
    payload: { transport_request_id: key, request_body: body }
  });
  const completed = (key, id) => ({
    type: 'model.response.completed',
    runId: 3,
    payload: { transport_request_id: key, response_id: id },
    usage
  });
  const raw = {
    id: 'sse',
    type: 'network.response',
    category: 'network',
    request_id: 's',
    url: 'https://host/v1/responses',
    body_text:
      'data: ' + JSON.stringify({ type: 'response.completed', response: { id: 'resp', usage, output: [] } }) + '\n\n'
  };
  const [derived] = deriveModelTraceEvents(raw, { runId: 3 });
  const events = [
    request('p', { generate: false }),
    completed('p', 'prewarm'),
    request('s', {}),
    raw,
    derived,
    request('x', { client_metadata: { retry_attempt: 1 } }),
    { type: 'model.response.delta', usage },
    completed('x', 'resp'),
    { type: 'turn.completed', runId: 3, usage }
  ];
  const stats = events.reduce(accumulateCodexStats, defaultCodexStats());
  assert.equal(stats.input_tokens, 50);
  assert.equal(stats.cached_input_tokens, 42);
  assert.equal(stats.output_tokens, 6);
  assert.equal(stats.prewarm_count, 1);
  assert.equal(stats.generation_count, 1);
  assert.equal(stats.retry_count, 1);
  assert.equal(stats.completion_count, 1);
  assert.equal(inspectRequestContext(events, 'missing').sequence.retries, 1);
});

test('incremental journal does not reserialize history, replays eviction and survives a torn final row', async (t) => {
  const root = await temp(t),
    file = join(root, 'archive.json');
  const store = await openCaptureStore(file, { compactAfter: 2 });
  const events = [{ id: 'a', type: 'model.request', body: 'x'.repeat(50000) }];
  async function flush() {
    store.schedule(() => ({ events }));
    assert.equal(await store.flush(), true);
  }
  await flush();
  const base = await readFile(file, 'utf8');
  events.push({ id: 'b', type: 'session.request' });
  await flush();
  assert.equal(await readFile(file, 'utf8'), base);
  assert.ok((await stat(file + '.journal')).size < 1024);
  events.shift();
  await flush();
  await appendFile(file + '.journal', '{"incomplete":');
  assert.deepEqual((await openCaptureStore(file)).initial.events, events);
  await flush();
  assert.equal(store.status().journal_batches, 0);
  assert.deepEqual((await openCaptureStore(file)).initial.events, events);
});

test('byte budget reports critical evictions even when no deltas remain', () => {
  const events = [];
  const buffer = createCaptureBuffer(events, 3000, 140);
  buffer.add({ type: 'model.request', id: 'old', text: 'x'.repeat(70) });
  assert.equal(buffer.add({ type: 'model.request', id: 'new', text: 'x'.repeat(70) })[0].id, 'old');
  assert.ok(buffer.bytes <= 140);
  assert.equal(events[0].id, 'new');
});

test(
  'compact browser stream defers large wire bodies; server can still provide exact bytes',
  { timeout: 8000 },
  async (t) => {
    const upstream = http.createServer((req, res) => {
      req.resume();
      res.end('ok');
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const app = await startServer({
      port: 0,
      options: { chatgptOrigin: 'http://127.0.0.1:' + upstream.address().port }
    });
    const url = 'http://127.0.0.1:' + app.server.address().port;
    const socket = new WebSocket(url.replace('http:', 'ws:') + '/ws/terminal?delivery=compact');
    t.after(async () => {
      socket.terminate();
      app.closeSockets();
      await app.stopProxy();
      app.server.close();
      upstream.closeAllConnections();
      upstream.close();
    });
    const snapshot = JSON.parse((await once(socket, 'message'))[0]);
    const wire = JSON.stringify({ input: 'hello'.repeat(16000) });
    const received = once(socket, 'message');
    await fetch(snapshot.proxy.base_url + '/responses', {
      method: 'POST',
      body: wire,
      headers: { 'content-type': 'application/json' }
    });
    const { event } = JSON.parse((await received)[0]);
    assert.equal(event.deferred_body, true);
    assert.equal(event.body_text, undefined);
    const full = await fetch(url + '/api/events/' + event.id).then((r) => r.json());
    assert.equal(full.body_text, wire);
  }
);

test('cancellation, network failure and success have distinct outcomes; old alerts clear but evidence stays', () => {
  const session = new TerminalSession();
  session.pipeProcess = { kill() {} };
  session.stop();
  session.finishRun(0, { exitCode: 1 });
  assert.equal(session.getStatus().outcome, 'stopped');
  assert.equal(conversationFailure([], 1, session.getStatus()), null);
  const failed = { type: 'network.ws.error', runId: 2, summary: 'TLS error' };
  const events = [failed, { type: 'session.failed', runId: 2, payload: { outcome: 'network_error' } }];
  assert.equal(conversationFailure(events, 2).network, true);
  assert.ok(latestFailure(events));
  events.push({ type: 'session.request', runId: 3 }, { type: 'turn.completed', runId: 3 });
  assert.equal(latestFailure(events), null);
  assert.equal(compactDiagnostic('TLS error\nTLS error').detail, 'TLS error');
});
