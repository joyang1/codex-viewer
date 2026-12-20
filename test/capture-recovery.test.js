import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readInferenceRoute, routeCodexCommand } from '../src/live/inference-route.js';
import { DirectBackendProxy } from '../src/live/direct-proxy.js';
import { selectNativeTrace, createNativeTraceReader } from '../src/live/native-trace.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { cliAnswer } from '../public/conversation-output.js';

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viewer-trace-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('route only to the selected configured provider, without publishing its prefix or query', async t => {
  const configPath = path.join(await temp(t), 'config.toml');
  const proxy = new DirectBackendProxy();
  proxy.boundPort = 3971;
  const options = { enabled: true, proxy, configPath, runId: 9 };
  const command = 'codex exec --json';
  const launch = () => routeCodexCommand(command, options);
  assert.equal(launch().route, 'default');
  await fs.writeFile(configPath, [
    'profile="work"',
    'instructions="""',
    'openai_base_url="https://unrelated.invalid"',
    '"""',
    '[profiles.work]',
    'model_provider="custom"',
    '[model_providers.custom]',
    'base_url="https://example.test/hidden/v1/"'
  ].join('\n'));
  const route = launch();
  const base = route.injected['model_providers.custom.base_url'];
  assert.ok(base.startsWith(proxy.baseUrl() + '/_provider/'));
  assert.doesNotMatch(route.command, /hidden|example\.test|unrelated/);
  const request = { url: new URL(base).pathname + '/responses?api-version=example' };
  const target = proxy.target(request);
  assert.equal(target.runId, 9);
  assert.equal(target.capture, true);
  assert.equal(target.transportUrl, 'https://example.test/hidden/v1/responses?api-version=example');
  assert.doesNotMatch(target.url, /hidden|api-version/);
  assert.equal(proxy.target({ url: new URL(base).pathname + '/mcp/responses' }).capture, false);
  assert.throws(() => proxy.target({ url: '/_provider/unknown/9/responses' }));
  await fs.writeFile(configPath, 'openai_base_url = "https://other.test/v2/"');
  assert.notEqual(launch().injected.openai_base_url, base);
  assert.equal(proxy.target(request).transportUrl, target.transportUrl);
  for (const url of ['https://user:password@other.test', 'file:///tmp/', 'https://other.test/v1?k=foo', 'https://other.test/v1#foo']) {
    await fs.writeFile(configPath, 'openai_base_url=' + JSON.stringify(url));
    assert.deepEqual(launch(), { command, issue: 'provider' });
  }
  await fs.writeFile(configPath, 'openai_base_url = "broken');
  assert.deepEqual(readInferenceRoute(configPath), { issue: 'config' });
});

const thread = '01234567-89ab-cdef-0123-456789abcdef';
const scope = { thread, cwd: '/workspace', start: 2000, end: 3000 };
const row = (type, payload, ms = 2200) => ({ type, payload, timestamp: new Date(ms).toISOString() });
const start = (turn_id, ms) => row('event_msg', { type: 'task_started', turn_id }, ms);
const user = content => ({ type: 'message', role: 'user', content });
const history = [
  row('session_meta', { id: thread, source: 'exec' }, 500),
  start('a', 1000),
  row('response_item', user('previous'), 1300),
  start('b', 2100),
  row('turn_context', { turn_id: 'b', cwd: scope.cwd }),
  row('response_item', user('current')),
  row('response_item', { type: 'configuration_update' }),
  row('response_item', { type: 'message', role: 'assistant', content: 'current reply' }),
  row('event_msg', { type: 'task_complete', turn_id: 'b', last_agent_message: 'current reply' }),
  start('c', 3100),
  row('response_item', user('future'), 3300)
];

test('local display stops before the assistant output, later turns and post-run records', () => {
  const trace = selectNativeTrace(history, scope);
  assert.deepEqual(trace.items, [user('previous'), user('current'), { type: 'configuration_update' }]);
  assert.equal(trace.answer, 'current reply');
  const ended = [...history.slice(0, 7), row('response_item', user('late'), 3100)];
  assert.deepEqual(selectNativeTrace(ended, scope).items, trace.items);
  for (const change of [{ thread: 'other' }, { cwd: '/other' }, { start: 900 }, { end: 3200 }]) {
    assert.equal(selectNativeTrace(history, { ...scope, ...change }), null);
  }
});

test('compaction replaces the old local input instead of concatenating it', () => {
  const compacted = row('compacted', { replacement_history: [user('summary')] }, 1500);
  const rows = [...history.slice(0, 3), compacted, ...history.slice(3)];
  assert.deepEqual(selectNativeTrace(rows, scope).items, [user('summary'), user('current'), { type: 'configuration_update' }]);
});

test('app-server fallback requires a Viewer rollout and the exact acknowledged turn', () => {
  const meta = { id: thread, source: 'vscode', originator: 'codex_viewer' };
  const records = [row('session_meta', meta), ...history.slice(1)];
  const exact = { ...scope, appTurnId: 'b' };
  assert.equal(selectNativeTrace(records, exact).answer, 'current reply');
  assert.equal(selectNativeTrace(records, scope), null);
  assert.equal(selectNativeTrace(records, { ...scope, appTurnId: 'a' }), null);
  assert.equal(selectNativeTrace(history, { ...scope, appTurnId: 'c' }), null);
  assert.equal(selectNativeTrace([row('session_meta', { ...meta, originator: 'other' }), ...records.slice(1)], exact), null);
});

test('native reader ignores symlinks, ambiguous submissions and already captured runs', async t => {
  const root = await temp(t);
  const session = path.join(root, 'sessions');
  await fs.mkdir(session);
  const file = path.join(session, 'rollout-' + thread + '.jsonl');
  const outside = path.join(root, 'outside');
  await fs.writeFile(outside, history.map(r => JSON.stringify(r)).join('\n') + '\n');
  const events = [
    row('session.request', { mode: 'native-new', submission_id: 'one', cwd: scope.cwd }, scope.start),
    row('thread.started', { thread_id: thread }),
    row('turn.completed', {}, scope.end)
  ].map(e => ({ ...e, runId: 1, stream: 'stdout' }));
  const read = createNativeTraceReader(session);
  await fs.symlink(outside, file);
  assert.equal(await read(events, 1, 'one'), null);
  await fs.unlink(file);
  await fs.copyFile(outside, file);
  assert.equal((await read(events, 1, 'one')).answer, 'current reply');
  assert.equal(await read([...events, events[0]], 1, 'one'), null);
  assert.equal(await read([...events, { type: 'model.request', runId: 1, payload: { request_body: {} } }], 1, 'one'), null);
});

test('CLI final answers attach only to the last generation of the same run, never to its inputs', () => {
  const request = id => ({ id, type: 'model.request', runId: 1, payload: { transport_request_id: id, request_body: { input: [user('ask')] } } });
  const message = (text, phase, runId = 1) => ({ type: 'item.completed', runId, payload: { item: { type: 'agent_message', phase, text } } });
  const events = [request('a'), message('checking', 'commentary'), request('b'), message('done', 'final_answer'),
    message('other', 'final_answer', 2), { type: 'item.completed', runId: 1, item: { type: 'command_execution', text: 'tool' } }];
  assert.equal(cliAnswer(events, 1), 'done');
  assert.equal(inspectRequestContext(events, 'a').reply, '');
  assert.equal(inspectRequestContext(events, 'b').reply, 'done');
  assert.deepEqual(inspectRequestContext(events, 'b').input, [user('ask')]);
  assert.equal(inspectRequestContext([...events, request('c')], 'c').reply, '');
});

test('a text-only response belongs to its own request, not the next one on the same connection', () => {
  const event = (id, type, payload) => ({ id, type, runId: 3, payload: { transport_request_id: 'ws', ...payload } });
  const events = [
    event('one', 'model.request', { request_body: { input: [user('first')], stream: true } }),
    event('part', 'model.response.delta', { delta: 'part', response_id: 'r1' }),
    event('done', 'model.response.message', { text: 'answer', response_id: 'r1', output_source: 'output_text.done' }),
    event('end', 'model.response.completed', { response_id: 'r1', response: { output: [] } }),
    event('two', 'model.request', { request_body: { input: [user('second')], stream: true } })
  ];
  const first = inspectRequestContext(events, 'one');
  assert.equal(first.reply, 'answer');
  assert.deepEqual(first.chain.current.output, []);
  assert.equal(inspectRequestContext(events, 'two').reply, '');
});
