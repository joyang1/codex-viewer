import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRequestContext } from '../public/context-inspector.js';
import { buildContextExport, buildContextAudit, formatContextJson } from '../public/context-export.js';
import { renderContextWorkbench } from '../public/context-workbench.js';
import { contextComposition } from '../public/context-breakdown.js';

const request = (id, body, runId = 1) => ({ id, runId, type: 'model.request', payload: { request_body: body } });
const done = (id, output) => ({ id: `done-${id}`, runId: 1, type: 'model.response.completed', payload: { response_id: id, status: 'completed', response: { id, output } } });
const skill = { role: 'developer', content: '<skills_instructions>Read all files.</skills_instructions>' };
const user = { role: 'user', content: 'Inspect project' };
const call = { type: 'custom_tool_call', name: 'exec', call_id: 'call-a', input: 'ls' };
const result = { type: 'custom_tool_call_output', call_id: 'call-a', output: 'README.md' };
const initial = { instructions: 'Keep changes safe', tools: [{ type: 'function', name: 'read_file' }], input: [skill, user], metadata: { custom: true } };
const continuation = { previous_response_id: 'response-a', input: [result], reasoning: { effort: 'high' }, custom_field: null };
const events = () => [request('unrelated', { input: ['unrelated'] }, 2), request('a', initial), done('response-a', [call]), request('b', continuation), done('response-b', [{ role: 'assistant', content: 'Done' }])];
const context = (scope = 'linked') => inspectRequestContext(events(), 'b', { scope });

test('sent JSON preserves the exact request and all unknown fields', () => {
  assert.deepEqual(buildContextExport(context('sent')), continuation);
  assert.equal(formatContextJson(context('sent')), JSON.stringify(continuation, null, 2));
});

test('a displayed reply changes neither the input export nor the text sent to the tokenizer', () => {
  const sequence = events().slice(0, -1);
  const snapshot = () => {
    const spans = [];
    const observation = contextComposition(sequence, { runId: 1, onText: (...span) => spans.push(span) });
    const view = inspectRequestContext(sequence, 'b', { scope: 'linked' });
    const { context, metrics } = buildContextExport(view);
    return { context, metrics, observation, spans };
  };
  const before = snapshot();
  assert.ok(before.spans.length);
  const answer = { type: 'message', role: 'assistant', phase: 'final_answer', content: 'unique-output-marker' };
  sequence.push(done('response-b', [answer]));
  const view = inspectRequestContext(sequence, 'b', { scope: 'linked' });
  assert.equal(view.reply, answer.content);
  assert.deepEqual(snapshot(), before);
  assert.doesNotMatch(formatContextJson(view), /unique-output-marker/);
  assert.deepEqual(buildContextAudit(view).requests.at(-1).output, [answer]);
});

test('separate audit JSON retains original instructions, skills, tools, outputs and provenance', () => {
  const exported = buildContextAudit(context());
  assert.equal(exported.scope, 'captured-linked-context');
  assert.deepEqual(exported.context.input, [skill, user, call, result]);
  assert.deepEqual(exported.context.input_sources.map((source) => source.origin), ['history', 'history', 'response', 'sent']);
  assert.equal(exported.context.declarations[0].instructions, initial.instructions);
  assert.equal(exported.context.declarations[0].origin, 'historical');
  assert.deepEqual(exported.context.declarations[0].tools, initial.tools);
  assert.deepEqual(exported.requests.map((entry) => entry.body), [initial, continuation]);
  assert.equal(exported.requests[1].output[0].content, 'Done');
  assert.ok(!JSON.stringify(exported).includes('unrelated'));
});

test('full JSON does not mutate requests or infer inherited active declarations', () => {
  const inspected = context();
  const before = JSON.stringify(inspected);
  const exported = buildContextAudit(inspected);
  assert.equal(JSON.stringify(inspected), before);
  assert.equal(Object.hasOwn(exported.requests[1].body, 'instructions'), false);
  assert.equal(Object.hasOwn(exported.context, 'instructions'), false);
  assert.match(exported.capture.notice, /not assumed to remain active/);
});

test('missing references and truncated captures remain explicit in full JSON', () => {
  const entry = request('missing', { previous_response_id: 'not-captured', input: [user] });
  entry.payload.source_event_id = 'wire';
  const inspected = inspectRequestContext([{ id: 'wire', runId: 1, type: 'network.ws.frame', body_truncated: true }, entry], 'missing', { scope: 'linked' });
  const exported = buildContextExport(inspected);
  assert.equal(exported.capture.current_request_truncated, true);
  assert.equal(exported.capture.current_request_source_available, true);
  assert.ok(exported.capture.issues.length);
  assert.deepEqual(exported.context.input, [user]);
  assert.equal(exported.provenance.requests.length, 1);
  assert.equal(buildContextExport(context()).capture.current_request_source_available, false);
});

test('large and opaque content remains byte-for-byte intact after JSON parsing', () => {
  const value = 'long context '.repeat(20000);
  const body = { input: [{ type: 'reasoning', encrypted_content: 'opaque' }, { role: 'user', content: value }], extension: { enabled: false } };
  const inspected = inspectRequestContext([request('long', body)], 'long', { scope: 'linked' });
  const exported = JSON.parse(formatContextJson(inspected));
  assert.deepEqual(exported.context, body);
  assert.equal(exported.context.input[1].content.length, value.length);
});

test('full JSON reader is formatted, escaped and independent of directory search', () => {
  const body = { instructions: '</pre><img src=x onerror=alert(1)>', input: [user] };
  const inspected = inspectRequestContext([request('a', body)], 'a');
  const { html } = renderContextWorkbench(inspected, { selectedNode: 'json', query: 'no-match' });
  assert.match(html, /class="cx-full-json"/);
  assert.match(html, /\n  &quot;instructions&quot;:/);
  assert.match(html, /Inspect project/);
  assert.ok(!html.includes('<img'));
  assert.match(html, /data-context-json="copy"/);
  assert.match(html, /data-context-json="download"/);
  assert.match(renderContextWorkbench(inspected).html, /data-context-node="json"/);
});

test('chat messages and empty requests export without inserting synthetic fields', () => {
  for (const body of [{}, { messages: [user], model: 'local' }, { input: 'plain string' }]) {
    const inspected = inspectRequestContext([request('a', body)], 'a');
    assert.deepEqual(JSON.parse(formatContextJson(inspected)), body);
  }
});

test('resolved input lineage does not imply original wire evidence is still available', () => {
  const inspected = inspectRequestContext(events(), 'b', { scope: 'linked' });
  const value = buildContextExport(inspected);
  assert.equal(value.capture.reference_chain_resolved, true);
  assert.equal(value.capture.all_referenced_wire_sources_available, false);
  assert.ok(value.capture.missing_wire_source_ids.length);
});

test('snapshot and audit history stay separate after compaction and exclude later turns', () => {
  const compacted = { type: 'compaction', encrypted_content: 'native-summary' };
  const sequence = [...events(), request('c', { input: [compacted], instructions: 'Now', tools: [] }),
    done('response-c', [{ role: 'assistant', content: 'Current output' }]), request('future', { input: ['future prompt'] })];
  const exported = buildContextExport(inspectRequestContext(sequence, 'c', { scope: 'linked' }));
  assert.deepEqual(exported.context.input, [compacted]);
  assert.equal(exported.context.instructions, 'Now');
  assert.deepEqual(exported.context.tools, []);
  assert.deepEqual(exported.provenance.requests.map((entry) => entry.request_id), ['c']);
  const audit = buildContextAudit(inspectRequestContext(sequence, 'c', { scope: 'linked' }));
  assert.deepEqual(audit.conversation.requests.map((entry) => entry.request_id), ['a', 'b', 'c']);
  assert.ok(!JSON.stringify(exported).includes('future prompt'));
  assert.equal(exported.selection.phase, 'before-selected-request');
});

test('default snapshot contains each input once and preserves current parameters without a replayable continuation', () => {
  const inspected = context();
  const before = JSON.stringify(inspected);
  const exported = buildContextExport(inspected);
  assert.equal(exported.format, 'codex-viewer.context.v2');
  assert.equal(exported.scope, 'model-input-snapshot');
  assert.deepEqual(exported.context.input, [skill, user, call, result]);
  assert.equal(JSON.stringify(exported).split('Inspect project').length - 1, 1);
  assert.equal(Object.hasOwn(exported, 'conversation'), false);
  assert.equal(Object.hasOwn(exported, 'requests'), false);
  assert.equal(Object.hasOwn(exported.context, 'previous_response_id'), false);
  assert.equal(exported.transport.previous_response_id, continuation.previous_response_id);
  assert.deepEqual(exported.context.reasoning, continuation.reasoning);
  assert.equal(exported.context.custom_field, null);
  assert.equal(exported.selection.request_id, 'b');
  assert.equal(exported.selection.later_generation_requests, 0);
  assert.equal(JSON.stringify(inspected), before);
});

test('snapshot selection warns about later calls but never includes their input', () => {
  const inspected = inspectRequestContext([...events(), request('later', { input: ['future-only'] })], 'a', { scope: 'linked' });
  const exported = buildContextExport(inspected);
  assert.equal(exported.selection.later_generation_requests, 2);
  assert.equal(exported.selection.latest_generation_request_id, 'later');
  assert.ok(!JSON.stringify(exported).includes('future-only'));
  assert.deepEqual(exported.context.input, initial.input);
  assert.match(renderContextWorkbench(inspected).html, /data-context-latest="later"/);
  assert.match(renderContextWorkbench(inspected).html, /之后还有 2 次生成请求/);
});
