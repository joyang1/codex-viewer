import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { once } from 'node:events';
import { serializeCapturedBody, enrichSerializedBody, enrichWsFrame } from '../src/live/proxy/body-capture.js';
import { DirectBackendProxy } from '../src/live/direct-proxy.js';
import { deriveModelTraceEvents } from '../src/live-server.js';
import { inspectRequestContext } from '../public/context-inspector.js';

const compress = { gzip: zlib.gzipSync, br: zlib.brotliCompressSync, deflate: zlib.deflateSync, zstd: zlib.zstdCompressSync };
const body = { model: 'fixture', input: [{ role: 'user', content: 'Exact \u4e2d\u6587 \n " \\ text' }], unknown: 1 };
const capture = (bytes, encoding, maxJsonBytes = 100000) => {
  const headers = { 'content-type': 'application/json', 'content-encoding': encoding };
  return enrichSerializedBody(serializeCapturedBody([bytes], bytes.length, headers, 100000), headers, { maxJsonBytes });
};
for (const [encoding, encode] of Object.entries(compress)) {
  test(`compressed ${encoding} capture parses exact JSON and retains original wire bytes`, { skip: !encode }, () => {
    const bytes = encode(JSON.stringify(body));
    const value = capture(bytes, encoding);
    assert.deepEqual(value.body_json, body);
    assert.deepEqual(Buffer.from(value.body_base64, 'base64'), bytes);
    assert.equal(value.body_decoded, true);
    assert.equal(value.content_encoding, encoding);
    assert.equal(value.body_encoding, 'decoded-utf8');
    assert.equal(value.body_text, JSON.stringify(body));
  });
}

test('ChatGPT Zstd request is inspectable without native Node Zstd and still bounded', () => {
  const bytes = Buffer.from('KLUv/SAlKQEAeyJtb2RlbCI6ImZpeHR1cmUiLCJpbnB1dCI6WyJoZWxsbyJdfQ==', 'base64');
  const native = zlib.zstdDecompressSync;
  try {
    zlib.zstdDecompressSync = undefined;
    const decoded = capture(bytes, 'zstd');
    assert.deepEqual(decoded.body_json, { model: 'fixture', input: ['hello'] });
    const wire = { ...decoded, id: 'frame', runId: 9, category: 'network', type: 'network.request', url: 'https://chatgpt.com/backend-api/codex/responses' };
    const [request] = deriveModelTraceEvents(wire, { runId: 9 });
    assert.deepEqual(inspectRequestContext([wire, request], request.id).input, ['hello']);
    assert.equal(capture(bytes, 'zstd', 16).body_json_truncated, true);
    assert.ok(capture(Buffer.concat([bytes, bytes]), 'zstd').body_decode_error);
    assert.ok(capture(bytes.subarray(0, -1), 'zstd').body_decode_error);
    if (compress.zstd) {
      const input = { input: ['a large input '.repeat(4000)] };
      assert.deepEqual(capture(compress.zstd(JSON.stringify(input)), 'zstd').body_json, input);
    }
  } finally {
    if (native) zlib.zstdDecompressSync = native;
    else delete zlib.zstdDecompressSync;
  }
});

test('binary Responses JSON retains its wire bytes without guessing at opaque frames', () => {
  const data = { type: 'response.create', ...body };
  const bytes = Buffer.from(JSON.stringify(data));
  const frame = enrichWsFrame(bytes, true, 2048, 2048);
  assert.deepEqual(frame.body_json, data);
  assert.equal(frame.is_binary, true);
  assert.deepEqual(Buffer.from(frame.body_base64, 'base64'), bytes);
  assert.deepEqual(capture(bytes, '').body_json, data);
  for (const other of [Buffer.from([1, 2, 3]), Buffer.from('{"type":"other"}'), Buffer.from([123, 255, 125])]) {
    assert.equal(enrichWsFrame(other, true, 2048, 2048).body_json, null);
  }
  assert.equal(enrichWsFrame(bytes, true, 12, 2048).body_json, null);
});

test('stacked encodings decode in reverse application order and stay bounded', () => {
  const bytes = zlib.brotliCompressSync(zlib.gzipSync(JSON.stringify(body)));
  assert.deepEqual(capture(bytes, 'gzip, br').body_json, body);
  for (const [encoding, encode] of Object.entries(compress)) {
    if (!encode) continue;
    const value = capture(encode(JSON.stringify({ input: 'x'.repeat(100000) })), encoding, 1024);
    assert.equal(value.body_json, null, encoding);
    assert.equal(value.body_json_truncated, true, encoding);
    assert.ok(value.body_decode_error, encoding);
  }
});

test('corrupt, unsupported and clipped compressed data never masquerade as decoded context', () => {
  for (const encoding of ['gzip', 'unsupported', 'constructor']) {
    const value = capture(Buffer.from('invalid compressed bytes'), encoding);
    assert.equal(value.body_json, null);
    assert.ok(value.body_decode_error);
    assert.ok(value.body_base64);
  }
  const headers = { 'content-type': 'application/json', 'content-encoding': 'gzip' };
  const bytes = zlib.gzipSync(JSON.stringify(body));
  const value = enrichSerializedBody(serializeCapturedBody([bytes.subarray(0, 8)], bytes.length, headers, 8), headers);
  assert.equal(value.body_truncated, true);
  assert.equal(value.body_json, null);
});

test('HTTP proxy decodes Zstd requests and gzip SSE only for observation, preserving bytes and continuation input', { skip: !compress.zstd, timeout: 10000 }, async t => {
  const received = [];
  const events = [];
  let seq = 0;
  const output = { type: 'function_call', id: 'item', call_id: 'call', name: 'read', arguments: '{}' };
  const sse = [{ type: 'response.output_item.done', item: output }, { type: 'response.completed', response: { id: 'r1', status: 'completed', output: [output] } }].map(value => `data: ${JSON.stringify(value)}\n\n`).join('');
  const encodedResponse = zlib.gzipSync(sse);
  const upstream = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    received.push({ headers: req.headers, bytes: Buffer.concat(chunks) });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'content-encoding': 'gzip', 'content-length': encodedResponse.length });
    res.end(encodedResponse);
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  const proxy = new DirectBackendProxy({ port: 0, openAiOrigin: origin, chatgptOrigin: origin, getRunId: () => 1,
    onEvent: event => { events.push(event, ...deriveModelTraceEvents(event, { runId: 1, nextSeq: () => ++seq })); } });
  t.after(async () => { await proxy.stop(); upstream.closeAllConnections(); await new Promise(resolve => upstream.close(resolve)); });
  await proxy.start();
  const result = { type: 'function_call_output', call_id: 'call', output: 'Exact result' };
  const inputs = [{ ...body, stream: true, client_metadata: { thread_id: 'fixture' } },
    { model: 'fixture', stream: true, client_metadata: { thread_id: 'fixture' }, previous_response_id: 'r1', input: [result] }];
  for (const [index, input] of inputs.entries()) {
    const bytes = zlib.zstdCompressSync(JSON.stringify(input, null, 2));
    const responseBytes = await new Promise((resolve, reject) => {
      const req = http.request(`${proxy.baseUrl()}/v1/responses`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'zstd', 'content-length': bytes.length } }, res => {
        const chunks = []; res.on('data', data => chunks.push(data)); res.on('end', () => resolve(Buffer.concat(chunks))); res.on('error', reject);
      });
      req.on('error', reject); req.end(bytes);
    });
    assert.deepEqual(received[index].bytes, bytes);
    assert.equal(received[index].headers['content-encoding'], 'zstd');
    assert.deepEqual(responseBytes, encodedResponse);
  }
  const requests = events.filter(event => event.type === 'model.request');
  assert.equal(requests.length, 2);
  const context = inspectRequestContext(events, requests[1].id, { scope: 'linked' });
  assert.deepEqual(context.chain.issues, []);
  assert.deepEqual(context.body, inputs[1]);
  assert.deepEqual(context.input, [...body.input, output, result]);
});
