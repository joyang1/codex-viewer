import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectHarnessEvidence, requestTransportMode } from '../public/harness-evidence.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { renderContextWorkbench } from '../public/context-workbench.js';

const event = (id, type, payload = {}, runId = 1) => ({ id, type, payload, stream: 'stdout', runId });
const request = { id: 'request', type: 'model.request', runId: 1, payload: { request_body: { input: [] } } };

test('native thread identity is explicit across runs and never inferred from model completion', () => {
  const events = [event('thread', 'thread.started', { thread_id: 'native-id' }), event('start', 'turn.started'), request,
    { id: 'response', runId: 1, type: 'model.response.completed', payload: { response_id: 'r1' } },
    event('resumed', 'thread.started', { thread_id: 'native-id' }, 2), event('other', 'thread.started', { thread_id: 'other-id' }, 3)];
  const before = inspectHarnessEvidence(events, 1);
  assert.deepEqual(before.threadIds, ['native-id']);
  assert.deepEqual(before.relatedRuns, [1, 2]);
  assert.deepEqual(before.boundaries.map((e) => e.type), ['thread.started', 'turn.started']);
  events.push(event('end', 'turn.failed', { error: { message: 'tool failed' } }));
  assert.equal(inspectHarnessEvidence(events, 1).boundaries.at(-1).type, 'turn.failed');
});

test('passive capture without CLI boundaries stays unknown and stderr is not a thread event', () => {
  const evidence = inspectHarnessEvidence([request, { ...event('stderr', 'thread.started', { thread_id: 'not-cli' }), stream: 'stderr' }], 1);
  assert.deepEqual(evidence.threadIds, []);
  assert.deepEqual(evidence.boundaries, []);
  assert.deepEqual(evidence.executions, []);
});

test('CLI execution updates preserve failure, result-vs-call types, and distinct thread scopes', () => {
  const events = [event('t1', 'thread.started', { thread_id: 'one' }),
    event('start', 'item.started', { item: { id: 'i1', type: 'command_execution', status: 'in_progress' } }),
    event('end', 'item.completed', { item: { id: 'i1', type: 'command_execution', status: 'failed', exit_code: 1 } }),
    event('result', 'item.completed', { item: { id: 'i2', type: 'function_call_output', name: 'read' } }),
    event('t2', 'thread.started', { thread_id: 'two' }),
    event('new', 'item.completed', { item: { id: 'i1', type: 'command_execution', status: 'completed' } })];
  const evidence = inspectHarnessEvidence(events, 1);
  assert.equal(evidence.executions.length, 3);
  assert.equal(evidence.executions[0].item.exit_code, 1);
  assert.equal(evidence.executions[1].item.type, 'function_call_output');
  assert.equal(evidence.executions[2].event.id, 'new');
});

test('transport classification never claims an unreferenced request is complete context', () => {
  assert.equal(requestTransportMode(request), '未带续接引用');
  assert.equal(requestTransportMode({ payload: { request_body: { previous_response_id: 'r1' } } }), '引用续接');
  assert.equal(requestTransportMode({ payload: { request_body: { previous_response_id: 'r1', generate: false } } }), '预热 / 设置');
});

test('source guidance is separate from captured evidence and escapes native payloads', () => {
  const value = '<img src=x onerror=alert(1)>';
  const context = inspectRequestContext([event('t1', 'thread.started', { thread_id: value }), request,
    event('end', 'turn.failed', { error: { message: value } })], 'request');
  const { html } = renderContextWorkbench(context, { selectedNode: 'harness' });
  assert.ok(!html.includes('<img'));
  assert.match(html, /turn.failed/);
  assert.match(html, /源码参照与观察边界/);
  assert.match(html, /不与网络请求强行一一配对/);
  assert.match(html, /exec_events.rs/);
  assert.match(html, /未带续接引用/);
});
