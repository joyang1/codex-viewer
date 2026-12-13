import test from 'node:test';
import assert from 'node:assert/strict';
import { contextComposition, measureContextComposition } from '../public/context-breakdown.js';

const count = data => Object.fromEntries(data.categories.map(item => [item.key, item.characters]));
const request = (id, runId, input, extra = {}) => ({ id, runId, type: 'model.request', payload: { source_event_id: `wire-${id}`, transport_request_id: 'socket', request_body: { input, ...extra } } });

test('composition partitions skill spans, schemas and conversation without double counting', () => {
  const skill = '<skills_instructions>## Skills\n- pdf: Read PDF</skills_instructions>';
  const native = { type: 'function', name: 'exec', description: 'Shell' };
  const mcp = { type: 'function', name: 'mcp__github__search', description: 'Search' };
  const data = measureContextComposition({ instructions: `abc${skill}xyz`, tools: [native, mcp] }, [
    { role: 'developer', content: [{ type: 'input_text', text: 'rules' }] },
    { role: 'user', content: [{ type: 'input_text', text: '你好' }] },
    { type: 'function_call', name: 'mcp__github__search', arguments: '{}' },
    { type: 'function_call_output', output: 'result' }
  ]);
  assert.deepEqual(count(data), { system: 11, tools: JSON.stringify(native).length, mcp: JSON.stringify(mcp).length, skills: skill.length, conversation: 10 });
  assert.equal(data.total, Object.values(count(data)).reduce((sum, n) => sum + n, 0));
  assert.ok(Math.abs(data.categories.reduce((sum, item) => sum + item.percent, 0) - 100) < 1e-10);
});

test('nested namespaces count each schema once and MCP descriptions do not classify native tools', () => {
  const native = { type: 'function', name: 'exec', description: 'Call mcp__github via code' };
  const remote = { type: 'function', name: 'mcp__search', parameters: { type: 'object' } };
  const ns = { type: 'namespace', name: 'functions', description: 'Tools', tools: [native, remote] };
  const data = measureContextComposition({}, [{ type: 'additional_tools', tools: [ns] }]);
  const { tools, ...metadata } = ns;
  assert.equal(count(data).tools, JSON.stringify(metadata).length + JSON.stringify(native).length);
  assert.equal(count(data).mcp, JSON.stringify(remote).length);
  assert.equal(count(data).conversation, 0);
});

test('media and opaque content never become character-based token estimates', () => {
  const data = measureContextComposition({}, [
    { role: 'user', content: [{ type: 'input_image', image_url: `data:image/png;base64,${'A'.repeat(200000)}` }] },
    { type: 'reasoning', encrypted_content: 'x'.repeat(50000), summary: [{ type: 'summary_text', text: 'summary' }] },
    { type: 'compaction', encrypted_content: 'secret' },
    { type: 'item_reference', id: 'unknown' }
  ]);
  assert.equal(data.total, 7);
  assert.deepEqual(data.excluded, { media: 1, opaque: 2, other: 1 });
  assert.equal(Object.hasOwn(data, 'tokens'), false);
});

test('only latest current-session inference counts; prewarm and unrelated threads are ignored', () => {
  const a = request('a', 1, ['old'], { client_metadata: { thread_id: 'a' } });
  const b = request('b', 2, ['new'], { client_metadata: { thread_id: 'a' } });
  const other = request('other', 2, ['foreign'], { client_metadata: { thread_id: 'b' } });
  const warm = request('warm', 2, [], { generate: false });
  const events = [a, b, other, warm];
  assert.equal(contextComposition(events, { threadId: 'a', runId: 2 }).requestId, 'b');
  assert.equal(contextComposition(events, { threadId: 'a', runId: 2 }).total, 3);
  assert.equal(contextComposition(events, {}), null);
  assert.equal(contextComposition(events, { runId: 99 }), null);
  assert.equal(contextComposition(events, { threadId: 'a' }).incomplete, true);
});

test('delta input includes captured prior output; authoritative compacted resend drops old categories', () => {
  const a = request('a', 1, ['old'], { instructions: 'rules' });
  const item = { id: 'item', runId: 1, type: 'model.response.item', payload: { transport_request_id: 'socket', item: { role: 'assistant', content: 'reply' } } };
  const done = { id: 'done', runId: 1, type: 'model.response.completed', payload: { transport_request_id: 'socket', response: { id: 'r', output: [{ role: 'assistant', content: 'reply' }] } } };
  const b = request('b', 1, ['next'], { previous_response_id: 'r' });
  const wire = event => ({ id: `wire-${event.id}`, runId: 1, type: 'network.ws.frame', body_json: event.payload.request_body });
  const events = [wire(a), a, item, done, wire(b), b];
  assert.equal(contextComposition(events, { runId: 1 }).total, 12);
  assert.equal(contextComposition(events, { runId: 1 }).incomplete, true, 'Missing raw ancestor output remains explicit');
  const c = request('c', 1, ['summary']);
  const result = contextComposition([...events, wire(c), c], { runId: 1 });
  assert.equal(result.total, 7);
  assert.equal(result.incomplete, false);
});
