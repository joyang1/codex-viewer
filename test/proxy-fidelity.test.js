import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { DirectBackendProxy } from '../src/live/direct-proxy.js';

test('HTTP proxy forwards original bytes even when its capture limit is exceeded', { timeout: 10000 }, async (t) => {
  let received;
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => { received = Buffer.concat(chunks).toString(); res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  const events = [];
  const proxy = new DirectBackendProxy({ port: 0, openAiOrigin: origin, chatgptOrigin: origin, maxBodyBytes: 1024, onEvent: (event) => events.push(event) });
  t.after(async () => { await proxy.stop(); upstream.closeAllConnections(); await new Promise((resolve) => upstream.close(resolve)); });
  await proxy.start();
  const body = '{ "input" : [{"role":"user","content":"' + 'payload '.repeat(1000) + '"}], "unknown_field": true }';
  const response = await fetch(`${proxy.baseUrl()}/v1/responses`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  assert.equal(await response.text(), '{"ok":true}');
  assert.equal(received, body);
  assert.equal(events.find((event) => event.type === 'network.request').body_truncated, true);
});

test('Responses WS stays WS, preserving every frame and its original run attribution', { timeout: 10000 }, async (t) => {
  const upstream = http.createServer();
  const wss = new WebSocketServer({ server: upstream });
  wss.on('connection', (ws) => ws.on('message', (data, isBinary) => ws.send(data, { binary: isBinary })));
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  const events = [];
  let run = 1;
  const proxy = new DirectBackendProxy({ port: 0, openAiOrigin: origin, chatgptOrigin: origin, getRunId: () => run, onEvent: (event) => events.push(event) });
  const clients = [];
  t.after(async () => { for (const client of clients) client.terminate(); for (const ws of wss.clients) ws.terminate(); await proxy.stop(); wss.close(); await new Promise((resolve) => upstream.close(resolve)); });
  await proxy.start();
  for (const path of ['/v1/responses', '/responses']) {
    run = 1;
    const ws = new WebSocket(proxy.baseUrl().replace('http:', 'ws:') + path);
    clients.push(ws);
    await once(ws, 'open');
    const frames = ['{ "type": "response.create", "input": [{"role":"user","content":"first"}], "unknown": 1 }', '{"type":"response.create","previous_response_id":"r1","input":[{"type":"custom_tool_call_output","call_id":"c1","output":"ok"}]}'];
    for (const frame of frames) {
      const echoed = once(ws, 'message');
      ws.send(frame);
      assert.equal(String((await echoed)[0]), frame);
      run = 2;
    }
  }
  const frames = events.filter((event) => event.type === 'network.ws.frame');
  assert.equal(frames.length, 8);
  assert.ok(frames.every((event) => event.runId === 1));
  assert.ok(!events.some((event) => event.type === 'network.request'));
});
