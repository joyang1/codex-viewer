import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRequestContext, splitContextLayers } from '../public/context-inspector.js';
import { enrichWsFrame } from '../src/live/proxy/body-capture.js';
import { DEFAULT_MAX_WS_BYTES, DEFAULT_MAX_JSON_BYTES } from '../src/live/proxy/constants.js';

const request = (id, body, runId = 1) => ({ id, runId, type: 'model.request', payload: { request_body: body, source_event_id: `source-${id}` } });

test('context inspection preserves full input and compares tool-return continuation requests', () => {
  const user = { role: 'user', content: 'inspect project' };
  const result = { type: 'function_call_output', call_id: 'call_1', output: 'file contents' };
  const events = [
    request('a', { instructions: 'rules', input: [user], tools: [{ name: 'read_file' }] }),
    { id: 'done', runId: 1, type: 'model.response.completed', payload: { response_id: 'response_1' } },
    { id: 'source-b', body_truncated: true },
    request('b', { instructions: 'new rules', previous_response_id: 'response_1', input: [user, result], tools: [{ name: 'read_file' }] })
  ];
  const context = inspectRequestContext(events, 'b');
  assert.equal(context.commonPrefix, 1);
  assert.deepEqual(context.input[1], result);
  assert.deepEqual(context.changes.map(({key}) => key).sort(), ['input', 'instructions', 'previous_response_id']);
  assert.equal(context.referencedResponse, null);
  assert.match(context.chain.issues.join(' '), /没有保留输出项/);
  assert.equal(context.truncated, true);
  assert.equal(context.tools[0].name, 'read_file');
});

test('context inspection handles replaced messages, absent history, and separate runs', () => {
  const events = [request('other', { input: ['unrelated'] }, 2), request('a', { messages: ['old'], tools: [] }), request('b', { messages: ['new'] })];
  const context = inspectRequestContext(events, 'b');
  assert.equal(context.commonPrefix, 0);
  assert.equal(context.requests.length, 2);
  assert.equal(context.changes.find(({key}) => key === 'tools').kind, 'removed');
  assert.equal(context.sourceAvailable, false);
  assert.equal(inspectRequestContext(events, 'a').previous, undefined);
  assert.equal(inspectRequestContext([], null), null);
});

test('context layers retain source roles and exact skill spans without duplicating tagged headings', () => {
  const instructions = 'rules\n<skills_instructions>\n## Skills\n- inspect\n</skills_instructions>\nend';
  const input = [
    { role: 'developer', content: [{ type: 'input_text', text: '## Skills\n- debug\n## Other\nnot a skill' }] },
    { type: 'function_call_output', call_id: 'a', output: 'done' },
    { role: 'user', content: 'Discuss skills without declaring any.' }
  ];
  const layers = splitContextLayers({ instructions }, input, 'input');
  assert.deepEqual(layers.systemPrompt.map((entry) => entry.role), ['instructions', 'developer']);
  assert.equal(layers.skills.length, 2);
  assert.equal(layers.skills[0].text, instructions.slice(layers.skills[0].start, layers.skills[0].end));
  assert.equal(layers.skills[1].source, 'input[0].content[0].text');
  assert.equal(layers.skills[1].text, '## Skills\n- debug');
  assert.equal(layers.toolIO[0].value.call_id, 'a');
});

test('default capture parses a real-sized context beyond the old 128 KiB limit', () => {
  const body = { type: 'response.create', instructions: 'x'.repeat(300_000), input: [] };
  const captured = enrichWsFrame(JSON.stringify(body), false, DEFAULT_MAX_WS_BYTES, DEFAULT_MAX_JSON_BYTES);
  assert.equal(captured.body_truncated, false);
  assert.deepEqual(captured.body_json, body);
  assert.equal(enrichWsFrame(JSON.stringify(body), false, 128 * 1024, DEFAULT_MAX_JSON_BYTES).body_truncated, true);
});
