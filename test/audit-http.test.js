import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { DirectBackendProxy, resolveProxyTarget } from '../src/live/direct-proxy.js';
import { resolveProxyUrl } from '../src/live/proxy/utils.js';

function configure(t, overrides) {
  for (const [key, value] of Object.entries(overrides)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
}

async function listen(t, server) {
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  });
  return 'http://127.0.0.1:' + server.address().port;
}

async function viewer(t, origin, options = {}) {
  const events = [], statuses = [];
  const proxy = new DirectBackendProxy({
    port: 0, openAiOrigin: origin, chatgptOrigin: origin,
    onEvent: event => events.push(event),
    onUpstreamStatus: status => statuses.push(status),
    ...options
  });
  await proxy.start();
  t.after(() => proxy.stop());
  return { proxy, events, statuses, url: proxy.baseUrl() + '/_cv/13' };
}

test('NO_PROXY handles absolute hostnames, IP literals and subnets without suffix matches on IPs', t => {
  const external = 'http://127.0.0.1:9999';
  configure(t, {
    https_proxy: external, wss_proxy: external, no_proxy: '',
    NO_PROXY: 'example.test:443,2001:db8::1,[2001:db8::2]:444,10.1.0.0/16,fd00::/8,0.0.8'
  });
  for (const host of [
    '127.2.3.4', '[::ffff:127.0.0.1]', 'localhost.', 'a.example.test.',
    '[2001:db8::1]', '[2001:db8::2]:444', '10.1.2.3', '[fd00::7]'
  ]) {
    assert.equal(resolveProxyUrl('https://' + host), null, host);
  }
  for (const host of ['badexample.test', 'example.test:444', '[2001:db8::2]', '10.2.3.4', '10.0.0.8']) {
    assert.equal(resolveProxyUrl('wss://' + host), external, host);
  }
});

test('catalog slash variants stay on ChatGPT; explicit API and key routes stay on OpenAI', () => {
  const options = { chatgptOrigin: 'http://127.0.0.1:1', openAiOrigin: 'http://127.0.0.1:2' };
  for (const path of ['/_cv/13/models/', '/models/?client_version=1']) {
    assert.equal(resolveProxyTarget(path, options).url, options.chatgptOrigin + '/backend-api/codex' + path.replace('/_cv/13', ''));
  }
  assert.equal(resolveProxyTarget('/models/', { ...options, headers: { 'chatgpt-account-id': 'fixture' } }).origin, options.chatgptOrigin);
  assert.equal(resolveProxyTarget('/_cv/13/models/', { ...options, headers: { authorization: 'Bearer sk-fixture' } }).origin, options.openAiOrigin);
  assert.equal(resolveProxyTarget('/_cv/13/v1/models/', options).origin, options.openAiOrigin);
});

test('standalone web.run uses the Codex provider root without becoming a model request', async t => {
  const input = '{"search_query":[{"q":"weather"}]}';
  const received = [];
  const origin = await listen(t, http.createServer(async (req, res) => {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    received.push([req.method, req.url, Buffer.concat(body).toString()]);
    res.writeHead(req.url === '/backend-api/codex/alpha/search?client=fixture' ? 200 : 404);
    res.end('{"results":[]}');
  }));
  const { url, events, statuses } = await viewer(t, origin);
  const response = await fetch(url + '/alpha/search?client=fixture', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: input
  });
  assert.deepEqual(received, [['POST', '/backend-api/codex/alpha/search?client=fixture', input]]);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '{"results":[]}');
  assert.deepEqual(events, []);
  assert.deepEqual(statuses, []);
  assert.equal(resolveProxyTarget('/alpha/search/').path, '/backend-api/codex/alpha/search/');
  assert.equal(resolveProxyTarget('/_cv/13/alpha/search', { headers: { authorization: 'Bearer sk-fixture' } }).url,
    'https://api.openai.com/v1/alpha/search');
  assert.equal(resolveProxyTarget('/_cv/13/mcp/alpha/search').path, '/backend-api/mcp/alpha/search');
  assert.equal(resolveProxyTarget('/_cv/13/alpha/search-other').path, '/backend-api/alpha/search-other');
});

test('MCP paths containing inference names are forwarded without captures or health changes', async t => {
  const origin = await listen(t, http.createServer((req, res) => {
    res.writeHead(403);
    res.end(req.url);
  }));
  const { url, events, statuses } = await viewer(t, origin);
  for (const path of ['/mcp/responses', '/codex/mcp/compact', '/mcp/tools/realtime?x=1']) {
    const res = await fetch(url + path, { method: 'POST', body: '{}' });
    assert.equal(res.status, 403);
    assert.equal(await res.text(), '/backend-api' + path);
  }
  assert.equal(events.length, 0);
  assert.equal(statuses.length, 0);
});

test('HTTP forwarding strips per-hop headers in both directions, not end-to-end fields', async t => {
  let received;
  const origin = await listen(t, http.createServer((req, res) => {
    received = req.headers;
    res.writeHead(200, {
      connection: 'X-Local-Response, close',
      'x-local-response': 'hop',
      'x-trace': 'returned',
      'proxy-authenticate': 'Basic'
    });
    res.write('first');
    res.end('second');
  }));
  const { url, events } = await viewer(t, origin);
  const response = await new Promise((resolve, reject) => {
    http.get(url + '/responses', {
      headers: {
        connection: 'keep-alive, X-Local-Request',
        'x-local-request': 'hop',
        'x-api-key': 'fixture',
        'x-trace': 'sent',
        'proxy-authorization': 'fixture'
      }
    }, resolve).on('error', reject);
  });
  let body = '';
  for await (const chunk of response) body += chunk;
  assert.equal(body, 'firstsecond');
  assert.equal(received['x-local-request'], undefined);
  assert.equal(received['proxy-authorization'], undefined);
  assert.equal(received['x-api-key'], 'fixture');
  assert.equal(received['x-trace'], 'sent');
  assert.equal(response.headers['x-local-response'], undefined);
  assert.equal(response.headers['proxy-authenticate'], undefined);
  assert.equal(response.headers['x-trace'], 'returned');
  assert.equal(events.find(e => e.type === 'network.request').headers['x-api-key'], '[REDACTED]');
});

test('HTTP observer exceptions do not interrupt forwarding, upstream status or cleanup', async t => {
  const origin = await listen(t, http.createServer((req, res) => {
    res.writeHead(req.url.includes('failure') ? 503 : 200);
    res.end('fixture');
  }));
  const states = [];
  const broken = () => { throw new Error('fixture observer failure'); };
  const { url, proxy } = await viewer(t, origin, {
    onEvent: broken, onError: broken,
    onUpstreamStatus(status) { states.push(status.state); broken(); }
  });
  for (const status of [503, 200]) {
    const res = await fetch(url + '/responses' + (status === 503 ? '?failure' : ''));
    assert.equal(res.status, status);
    assert.equal(await res.text(), 'fixture');
  }
  assert.deepEqual(states, ['error', 'ok']);
  assert.equal(proxy.relays.size, 0);
});

test('invalid HTTP final statuses become one 502, without terminating the proxy', { timeout: 4000 }, async t => {
  const statusesOnWire = [
    '099 Test', '101 Test', '600 Test',
    '101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket'
  ];
  let attempts = 0;
  const origin = await listen(t, net.createServer(socket => socket.once('data', () => {
    socket.end('HTTP/1.1 ' + statusesOnWire[attempts++] + '\r\nContent-Length: 0\r\n\r\n');
  })));
  const { url, statuses, events, proxy } = await viewer(t, origin);
  for (let i = 0; i < statusesOnWire.length; ++i) {
    const res = await fetch(url + '/responses');
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error.code, 'INVALID_UPSTREAM_STATUS');
  }
  assert.equal(attempts, statusesOnWire.length);
  assert.deepEqual(statuses.map(s => s.state), statusesOnWire.map(() => 'error'));
  assert.equal(events.filter(e => e.type === 'network.error').length, attempts);
  assert.equal(proxy.relays.size, 0);
});

test('a silent upstream before headers produces one 504 and closes the request', { timeout: 4000 }, async t => {
  const origin = await listen(t, http.createServer(() => {}));
  const { url, statuses, events, proxy } = await viewer(t, origin, { responseTimeoutMs: 120 });
  const res = await fetch(url + '/responses');
  assert.equal(res.status, 504);
  assert.equal((await res.json()).error.code, 'ETIMEDOUT');
  assert.deepEqual(statuses.map(s => s.code), ['ETIMEDOUT']);
  assert.equal(events.filter(e => e.type === 'network.error').length, 1);
  assert.equal(proxy.relays.size, 0);
});

for (const scenario of ['timeout', 'reset', 'cancel']) {
  test('streaming HTTP: ' + scenario + ' releases the upstream without a false success', { timeout: 4000 }, async t => {
    let connection, closed;
    const origin = await listen(t, http.createServer((req, res) => {
      connection = req.socket;
      closed = once(res, 'close');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {}\n\n');
    }));
    const { url, statuses, events, proxy } = await viewer(t, origin, { responseTimeoutMs: 250 });
    const res = await fetch(url + '/responses');
    const reader = res.body.getReader();
    assert.equal((await reader.read()).done, false);
    if (scenario === 'reset') connection.destroy();
    if (scenario === 'cancel') await reader.cancel();
    else await assert.rejects(reader.read());
    await closed;
    const errors = scenario === 'cancel' ? [] : [scenario === 'timeout' ? 'ETIMEDOUT' : 'ECONNRESET'];
    assert.deepEqual(statuses.map(s => s.code), errors);
    assert.deepEqual(events.filter(e => e.type === 'network.error').map(e => e.error_code), errors);
    assert.equal(events.some(e => e.type === 'network.response'), false);
    assert.equal(proxy.relays.size, 0);
  });
}

for (const phase of ['CONNECT', 'TLS']) {
  test('connection deadline covers stalled ' + phase + ' and closes the tunnel', { timeout: 4000 }, async t => {
    let attempts = 0, closed;
    const tunnel = await listen(t, net.createServer(socket => {
      attempts++;
      closed = once(socket, 'close');
      socket.once('data', () => {
        if (phase === 'TLS') socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
      });
    }));
    configure(t, { no_proxy: '', NO_PROXY: '', https_proxy: tunnel });
    // Only the loopback stub sees this CONNECT authority. It never dials out.
    const { url, statuses, proxy } = await viewer(t, 'https://fixture.invalid', {
      upstreamTimeoutMs: 200, responseTimeoutMs: 5000
    });
    const res = await fetch(url + '/responses');
    assert.equal(res.status, 504);
    assert.equal((await res.json()).error.code, 'ETIMEDOUT');
    assert.equal(attempts, 1);
    await closed;
    assert.deepEqual(statuses.map(s => s.code), ['ETIMEDOUT']);
    assert.equal(proxy.relays.size, 0);
  });
}
