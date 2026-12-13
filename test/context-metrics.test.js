import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRequestContext } from '../public/context-inspector.js';
import { buildContextExport } from '../public/context-export.js';
import { renderContextWorkbench } from '../public/context-workbench.js';

test('a smaller delta wire packet can have a larger full model input; both sizes stay explicit', () => {
  const history = { role: 'user', content: 'PDF page image '.repeat(1000) };
  const response = { role: 'assistant', content: 'read another page' };
  const delta = { type: 'custom_tool_call_output', call_id: 'read-page', output: 'PDF page two '.repeat(600) };
  const request = (id, body) => ({ id, runId: 1, type: 'model.request', payload: { request_body: body } });
  const events = [request('seven', { input: [history] }), { id: 'done', runId: 1, type: 'model.response.completed', payload: { response_id: 'r7', response: { id: 'r7', output: [response] } } }, request('eight', { previous_response_id: 'r7', input: [delta] })];
  const c = inspectRequestContext(events, 'eight', { scope: 'linked' });
  const seven = c.requestMetrics.get('seven');
  const eight = c.requestMetrics.get('eight');
  assert.ok(seven.wire_request_characters > eight.wire_request_characters);
  assert.ok(seven.context_input_characters < eight.context_input_characters);
  assert.equal(eight.context_input_items, 3);
  assert.equal(eight.context_input_characters, JSON.stringify([history, response, delta]).length);
  assert.deepEqual(buildContextExport(c).metrics, eight);
  assert.match(renderContextWorkbench(c).html, /class="cx-call-context"/);
  assert.match(renderContextWorkbench(c).html, /本次发送/);
});
