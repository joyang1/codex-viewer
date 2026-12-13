import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContextChain } from '../public/context-chain.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { renderContextWorkbench } from '../public/context-workbench.js';
import { deriveModelTraceEvents } from '../src/live-server.js';

const req = (id, body, transport = 'ws', runId = 1) => ({ id, runId, type: 'model.request', payload: { request_body: body, transport_request_id: transport } });
const done = (id, output = [], transport = 'ws', runId = 1) => ({ id: `done-${id}`, runId, type: 'model.response.completed', payload: { response_id: id, status: 'completed', response: { id, output }, transport_request_id: transport } });
const user = { role: 'user', content: 'Inspect project' };
const call = { type: 'function_call', id: 'item-call', name: 'read_file', call_id: 'call-a', arguments: '{"path":"README.md"}' };
const result = { type: 'function_call_output', call_id: 'call-a', output: 'Project documentation' };
const events = () => [req('a', { instructions: 'Keep changes safe', tools: [{ name: 'read_file', type: 'function' }], input: [user] }), done('r1', [call]), req('b', { previous_response_id: 'r1', input: [result] }), done('r2', [{ role: 'assistant', type: 'message', content: 'Done' }])];

test('continuations expose sent input separately from captured input + output history', () => {
  const context = inspectRequestContext(events(), 'b', { scope: 'linked' });
  assert.deepEqual(context.input, [user, call, result]);
  assert.deepEqual(context.sentInput, [result]);
  assert.deepEqual(context.origins.map((entry) => entry.origin), ['history', 'response', 'sent']);
  assert.equal(context.toolDefinitions.length, 0);
  assert.equal(context.systemPrompt.length, 0);
  assert.deepEqual(inspectRequestContext(events(), 'b').input, [result]);
  assert.equal(context.chain.calls[0].results[0].requestId, 'b');
});

test('missing, forward and cross-run response references are never invented', () => {
  for (const sequence of [
    [req('b', { previous_response_id: 'missing', input: [result] })],
    [req('b', { previous_response_id: 'r1', input: [result] }), done('r1')],
    [req('a', { input: [user] }, 'ws', 2), done('r1', [call], 'ws', 2), req('b', { previous_response_id: 'r1', input: [result] })]
  ]) {
    const chain = buildContextChain(sequence, 'b');
    assert.equal(chain.ancestry.length, 1);
    assert.equal(chain.linked.length, 1);
    assert.ok(chain.issues.length);
  }
});

test('interleaved transport connections and branching references retain correct parents', () => {
  const sequence = [req('a', { input: ['A'] }, 'one'), req('b', { input: ['B'] }, 'two'), done('ra', [call], 'one'), done('rb', [], 'two'), req('c', { previous_response_id: 'ra', input: [result] }, 'three')];
  assert.deepEqual(buildContextChain(sequence, 'c').ancestry.map((entry) => entry.event.id), ['a', 'c']);
});

test('streamed output items win over completed output snapshots without duplicate replay', () => {
  const sequence = [req('a', { input: [user] }), { id: 'item', runId: 1, type: 'model.tool_call', payload: { item: call, transport_request_id: 'ws' } }, done('r1', [call]), req('b', { previous_response_id: 'r1', input: [result] })];
  assert.deepEqual(buildContextChain(sequence, 'b').linked.map((entry) => entry.value), [user, call, result]);
});

test('complete resend does not append old input and retries remain separate records', () => {
  const sequence = [...events(), req('c', { input: [user, call, result] })];
  const chain = buildContextChain(sequence, 'c');
  assert.equal(chain.ancestry.length, 1);
  assert.equal(chain.linked.length, 3);
  assert.equal(chain.records.length, 3);
});

test('reasoning and compaction output items are retained as opaque protocol evidence', () => {
  for (const type of ['reasoning', 'compaction']) {
    const event = deriveModelTraceEvents({ id: 'raw', request_id: 'socket', type: 'network.ws.frame', category: 'network', url: 'wss://chatgpt.com/backend-api/codex/responses', direction: 'server_to_client', body_json: { type: 'response.output_item.done', item: { type, encrypted_content: 'opaque' } } })[0];
    assert.equal(event.type, 'model.response.item');
    assert.equal(event.payload.transport_request_id, 'socket');
    assert.equal(event.payload.item.encrypted_content, 'opaque');
  }
});

test('linked views show provenance, drillable categories, outputs and tool result destinations', () => {
  const context = inspectRequestContext(events(), 'b', { scope: 'linked' });
  assert.match(renderContextWorkbench(context).html, /历史输出/);
  assert.match(renderContextWorkbench(context, { selectedNode: 'harness' }).html, /定位回传请求/);
  assert.match(renderContextWorkbench(context, { selectedNode: 'group:tools' }).html, /read_file/);
  assert.match(renderContextWorkbench(context, { selectedNode: 'output:0' }).html, /Done/);
});

test('duplicate response IDs and overlapping requests stop unsafe ancestry', () => {
  const sequence = [req('a', { input: ['A'] }), done('r1'), req('b', { input: ['B'] }), done('r1'), req('c', { previous_response_id: 'r1', input: ['C'] })];
  assert.equal(buildContextChain(sequence, 'c').ancestry.length, 1);
  assert.ok(buildContextChain(sequence, 'c').issues.length);
  const overlap = [req('a', { input: ['A'] }), req('b', { input: ['B'] }), done('r1'), req('c', { previous_response_id: 'r1', input: ['C'] })];
  assert.equal(buildContextChain(overlap, 'c').ancestry.length, 1);
});

test('reused call IDs do not attach results of later calls to earlier ones', () => {
  const sequence = [...events(), req('c', { input: ['again'] }), done('r3', [call]), req('d', { previous_response_id: 'r3', input: [{ ...result, output: 'second' }] })];
  const chain = buildContextChain(sequence, 'd');
  assert.equal(chain.calls.length, 2);
  assert.deepEqual(chain.calls[0].results.map((entry) => entry.requestId), ['b']);
  assert.deepEqual(chain.calls[1].results.map((entry) => entry.requestId), ['d']);
});

test('explicit native thread and response references cross viewer runs without mixing sessions', () => {
  const meta = { thread_id: 'native-thread', turn_id: 'turn-one' };
  const sequence = [req('a', { input: [user], client_metadata: meta }), done('r1', [call]),
    req('b', { previous_response_id: 'r1', input: [result], client_metadata: { ...meta, turn_id: 'turn-two' } }, 'ws2', 2)];
  const c = inspectRequestContext(sequence, 'b', { scope: 'linked' });
  assert.deepEqual(c.input, [user, call, result]);
  assert.deepEqual(c.requests.map((e) => e.id), ['a', 'b']);
  assert.equal(c.nativeTurnIds.length, 2);
  sequence[2].payload.request_body.client_metadata.thread_id = 'different-thread';
  assert.deepEqual(buildContextChain(sequence, 'b').linked.map((item) => item.value), [result]);
  assert.ok(buildContextChain(sequence, 'b').issues.length);
});

test('observed stream items cannot be silently supplemented with terminal-only items', () => {
  const reasoning = { id: 'reasoning', type: 'reasoning', encrypted_content: 'opaque' };
  const sequence = [req('a', { input: [user] }),
    { id: 'streamed', runId: 1, type: 'model.tool_call', payload: { item: call, transport_request_id: 'ws' } },
    done('r1', [reasoning, call]), req('b', { previous_response_id: 'r1', input: [result] })];
  const chain = buildContextChain(sequence, 'b');
  assert.deepEqual(chain.linked.map((entry) => entry.value), [result]);
  assert.match(chain.issues.join(' '), /流式完成项缺失/);
  assert.deepEqual(chain.records[0].outputSources.map((source) => source.eventId), ['streamed']);
});

test('post-compaction input replaces the old baseline and subsequent deltas use only the new baseline', () => {
  const compacted = { type: 'compaction', encrypted_content: 'native-opaque-summary' };
  const later = { role: 'user', content: 'Continue after compaction' };
  const sequence = [...events(), req('c', { input: [compacted, later], instructions: 'Current rules', tools: [] }),
    done('r3', [call]), req('d', { previous_response_id: 'r3', input: [result], instructions: 'Current rules', tools: [] })];
  const c = inspectRequestContext(sequence, 'd', { scope: 'linked' });
  assert.deepEqual(c.input, [compacted, later, call, result]);
  assert.deepEqual(c.chain.ancestry.map((record) => record.event.id), ['c', 'd']);
  assert.deepEqual(c.systemPrompt.map((entry) => entry.value), ['Current rules']);
  assert.equal(c.toolDefinitions.length, 0);
  assert.equal(c.input.includes(user), false);
});

test('repeated top-level declarations are not accumulated as active context', () => {
  const sequence = events();
  sequence[2].payload.request_body.instructions = 'Current only';
  sequence[2].payload.request_body.tools = [{ name: 'new_tool', type: 'function' }];
  const c = inspectRequestContext(sequence, 'b', { scope: 'linked' });
  assert.deepEqual(c.systemPrompt.map((entry) => entry.value), ['Current only']);
  assert.deepEqual(c.toolDefinitions.map((entry) => entry.name), ['new_tool']);
});
