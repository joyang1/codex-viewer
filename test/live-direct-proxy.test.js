import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProxyErrorBody,
  buildResponsesCreateBody,
  enrichSerializedBody,
  extractMessageBody,
  flushPendingWsFrames,
  injectCodexBaseUrl,
  mapProxyPath,
  normalizeWsClosePayload,
  parseSseChunkBuffer,
  resolveProxyTarget,
  summarizeProxyError
} from '../src/live/direct-proxy.js';

test('mapProxyPath prefixes backend-api', () => {
  assert.equal(mapProxyPath('/plugins/featured?platform=codex'), '/backend-api/plugins/featured?platform=codex');
  assert.equal(mapProxyPath('/responses'), '/backend-api/codex/responses');
  assert.equal(mapProxyPath('/models'), '/v1/models');
  assert.equal(mapProxyPath('/realtime?model=gpt-4o-realtime-preview'), '/v1/realtime?model=gpt-4o-realtime-preview');
  assert.equal(mapProxyPath('/backend-api/models'), '/backend-api/models');
});

test('resolveProxyTarget routes codex responses to chatgpt upstream', () => {
  const target = resolveProxyTarget('/responses?stream=true', {
    openAiOrigin: 'https://api.openai.com',
    chatgptOrigin: 'https://chatgpt.com'
  });

  assert.equal(target.origin, 'https://chatgpt.com');
  assert.equal(target.path, '/backend-api/codex/responses?stream=true');
  assert.equal(target.url, 'https://chatgpt.com/backend-api/codex/responses?stream=true');
});

test('resolveProxyTarget routes realtime websocket path to OpenAI upstream', () => {
  const target = resolveProxyTarget('/realtime?model=gpt-4o-realtime-preview', {
    openAiOrigin: 'https://api.openai.com',
    chatgptOrigin: 'https://chatgpt.com'
  });

  assert.equal(target.origin, 'https://api.openai.com');
  assert.equal(target.path, '/v1/realtime?model=gpt-4o-realtime-preview');
  assert.equal(target.url, 'https://api.openai.com/v1/realtime?model=gpt-4o-realtime-preview');
});

test('injectCodexBaseUrl injects config into codex command', () => {
  const command = injectCodexBaseUrl('codex exec --json "say hi"', 'http://127.0.0.1:39100');

  assert.ok(command.includes('-c openai_base_url=\'"http://127.0.0.1:39100"\''));
  assert.ok(command.includes('-c chatgpt_base_url=\'"http://127.0.0.1:39100"\''));
  assert.ok(command.includes('exec --json "say hi"'));
});

test('injectCodexBaseUrl leaves non-codex command unchanged', () => {
  assert.equal(injectCodexBaseUrl('npm test', 'http://127.0.0.1:39100'), 'npm test');
});

test('mentioning base URL config names inside a prompt cannot disable the proxy', () => {
  const command = injectCodexBaseUrl('codex exec --json "explain openai_base_url and chatgpt_base_url"', 'http://127.0.0.1:39100');
  assert.match(command, /-c openai_base_url=/);
  assert.match(command, /-c chatgpt_base_url=/);
});

test('extractMessageBody reads messages payload', () => {
  const body = extractMessageBody({
    model: 'gpt-5.3-codex',
    messages: [
      { role: 'system', content: 'You are codex.' },
      { role: 'user', content: [{ type: 'text', text: 'fix failing test' }] }
    ]
  });

  assert.equal(body.model, 'gpt-5.3-codex');
  assert.equal(body.message_count, 2);
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[1].text, /fix failing test/);
});

test('extractMessageBody synthesizes messages from string input and instructions', () => {
  const body = extractMessageBody({
    model: 'gpt-5.4',
    instructions: 'You are Codex.',
    input: 'Fix the failing websocket request flow.'
  });

  assert.equal(body.model, 'gpt-5.4');
  assert.equal(body.message_count, 2);
  assert.equal(body.messages[0].role, 'instructions');
  assert.match(body.messages[0].text, /You are Codex/);
  assert.equal(body.messages[1].role, 'user');
  assert.match(body.messages[1].text, /Fix the failing websocket request flow/);
});

test('extractMessageBody combines instructions with input message array', () => {
  const body = extractMessageBody({
    model: 'gpt-5.4',
    instructions: 'Follow the workspace policy.',
    input: [
      {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: '今天上海天气怎么样' }]
      },
      {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_image', image_url: { url: 'file:///tmp/city.png' } }]
      }
    ]
  });

  assert.equal(body.model, 'gpt-5.4');
  assert.equal(body.message_count, 3);
  assert.equal(body.messages[0].role, 'instructions');
  assert.match(body.messages[0].text, /workspace policy/);
  assert.equal(body.messages[1].role, 'user');
  assert.match(body.messages[1].text, /上海天气/);
  assert.equal(body.messages[2].role, 'user');
  assert.match(body.messages[2].text, /\[image\]/);
  assert.match(body.source_path, /instructions/);
  assert.match(body.source_path, /input/);
});

test('extractMessageBody retains inline tool output items in input array', () => {
  const body = extractMessageBody({
    model: 'gpt-5.4',
    previous_response_id: 'resp_prev_1',
    input: [
      {
        type: 'function_call_output',
        call_id: 'call_1',
        output: 'Search results: today is sunny in Shanghai.'
      }
    ]
  });

  assert.equal(body.model, 'gpt-5.4');
  assert.equal(body.message_count, 1);
  assert.equal(body.messages[0].role, 'function_call_output');
  assert.match(body.messages[0].text, /sunny in Shanghai/);
});

test('enrichSerializedBody parses json body and usage', () => {
  const captured = enrichSerializedBody(
    {
      body_text: JSON.stringify({
        usage: { input_tokens: 123, output_tokens: 20 },
        messages: [{ role: 'user', content: 'hello' }]
      }),
      body_base64: null,
      body_encoding: 'utf8',
      body_bytes: 80,
      body_truncated: false
    },
    { 'content-type': 'application/json' },
    { maxJsonBytes: 4096 }
  );

  assert.equal(captured.body_json?.usage?.input_tokens, 123);
  assert.equal(captured.usage?.input_tokens, 123);
  assert.equal(captured.message_body?.message_count, 1);
});

test('summarizeProxyError formats timeout errors clearly', () => {
  const error = new Error('connect ETIMEDOUT 103.252.114.11:443');
  error.code = 'ETIMEDOUT';

  const summary = summarizeProxyError(error, 'https://api.openai.com/v1/responses');

  assert.equal(summary.code, 'ETIMEDOUT');
  assert.equal(summary.endpoint, 'api.openai.com:443');
  assert.match(summary.summary, /Upstream timeout reaching api\.openai\.com:443/);
});

test('summarizeProxyError formats dns failures clearly', () => {
  const error = new Error('getaddrinfo ENOTFOUND api.openai.com');
  error.code = 'ENOTFOUND';

  const summary = summarizeProxyError(error, 'https://api.openai.com/v1/responses');

  assert.equal(summary.code, 'ENOTFOUND');
  assert.match(summary.summary, /DNS lookup failed for api\.openai\.com:443/);
});

test('buildProxyErrorBody exposes OpenAI-style nested error message', () => {
  const body = buildProxyErrorBody({
    summary: 'Upstream timeout reaching api.openai.com:443',
    message: 'connect ETIMEDOUT 103.252.114.11:443',
    code: 'ETIMEDOUT',
    endpoint: 'api.openai.com:443'
  });

  assert.equal(body.status, 502);
  assert.equal(body.error?.message, 'Upstream timeout reaching api.openai.com:443');
  assert.equal(body.error?.type, 'proxy_error');
  assert.equal(body.error?.code, 'ETIMEDOUT');
  assert.equal(body.detail, 'connect ETIMEDOUT 103.252.114.11:443');
});

test('buildResponsesCreateBody converts websocket frame into responses body', () => {
  const body = buildResponsesCreateBody(
    JSON.stringify({
      type: 'response.create',
      model: 'gpt-5.4',
      input: 'say hi'
    })
  );

  assert.equal(body?.type, undefined);
  assert.equal(body?.model, 'gpt-5.4');
  assert.equal(body?.input, 'say hi');
  assert.equal(body?.stream, true);
});

test('parseSseChunkBuffer extracts data events and keeps remainder', () => {
  const parsed = parseSseChunkBuffer(
    'event: response.created\ndata: {"type":"response.created"}\n\n' +
      'data: {"type":"response.completed"}\n\n' +
      'data: {\"type\":\"partial\"}'
  );

  assert.deepEqual(parsed.events, [
    '{"type":"response.created"}',
    '{"type":"response.completed"}'
  ]);
  assert.equal(parsed.remaining, 'data: {"type":"partial"}');
});

test('flushPendingWsFrames replays buffered websocket frames in order', () => {
  const sent = [];
  const socket = {
    readyState: 1,
    OPEN: 1,
    send(data, options) {
      sent.push({ data, options });
    }
  };
  const pending = [
    { data: '{"type":"response.create"}', isBinary: false },
    { data: Buffer.from([1, 2, 3]), isBinary: true }
  ];

  const flushed = flushPendingWsFrames(socket, pending);

  assert.equal(flushed, 2);
  assert.equal(pending.length, 0);
  assert.deepEqual(sent, [
    { data: '{"type":"response.create"}', options: { binary: false } },
    { data: Buffer.from([1, 2, 3]), options: { binary: true } }
  ]);
});

test('flushPendingWsFrames waits for open socket', () => {
  const pending = [{ data: 'hello', isBinary: false }];
  const socket = {
    readyState: 0,
    OPEN: 1,
    send() {
      throw new Error('should not send');
    }
  };

  const flushed = flushPendingWsFrames(socket, pending);

  assert.equal(flushed, 0);
  assert.equal(pending.length, 1);
});

test('normalizeWsClosePayload drops reserved close codes', () => {
  const normalized = normalizeWsClosePayload(1006, 'abnormal closure');

  assert.equal(normalized.code, null);
  assert.equal(normalized.reason, '');
});

test('normalizeWsClosePayload keeps valid close code and trims long reason', () => {
  const reason = 'x'.repeat(200);
  const normalized = normalizeWsClosePayload(1011, reason);

  assert.equal(normalized.code, 1011);
  assert.ok(Buffer.byteLength(normalized.reason, 'utf8') <= 123);
  assert.match(normalized.reason, /^x+$/);
});

test('normalizeWsClosePayload preserves utf8 reason within ws limit', () => {
  const reason = '代理关闭';
  const normalized = normalizeWsClosePayload(1000, Buffer.from(reason, 'utf8'));

  assert.equal(normalized.code, 1000);
  assert.equal(normalized.reason, reason);
});
