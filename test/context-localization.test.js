import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { buildContextNodes, readableContextText, renderContextWorkbench } from '../public/context-workbench.js';
import { getLocale, setLocale, translate } from '../public/i18n.js';
import { jsonValueAtPath, mountJsonTree, renderJsonTree } from '../public/json-tree.js';

afterEach(() => setLocale('zh-CN', { persist: false }));

const han = /\p{Script=Han}/u;
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// Synthetic data only: no capture files, network requests or model execution.
function fixture({ populated = false } = {}) {
  const input = populated ? [
    { role: 'user', content: 'A synthetic prompt' },
    { type: 'function_call', name: 'test_tool', call_id: 'call-1', arguments: '{"path":"/tmp/test"}' },
    { type: 'function_call_output', call_id: 'call-1', output: 'A synthetic tool result' },
    { type: 'additional_tools', tools: [] },
    { type: 'input_image', image_url: 'https://example.invalid/image.png' },
    { type: 'reasoning', encrypted_content: 'synthetic-encrypted-content' },
  ] : [];
  const body = populated ? { model: 'test-model', input, instructions: 'Synthetic instructions', tools: [], previous_response_id: 'response-before' } : {};
  const event = { id: 'request-1', runId: 1, payload: { request_body: body } };
  const record = { event, body, input, output: populated ? [{ type: 'message', role: 'assistant', content: 'Synthetic output' }] : [], outputSources: [{ source: 'response.output[0]' }] };
  const step = { requestId: event.id, wireIndex: 1, generationIndex: 1, setup: false };
  const metrics = { wire_request_characters: JSON.stringify(body).length, context_input_characters: JSON.stringify(input).length, context_input_items: input.length, reference_chain_resolved: true };
  const context = {
    event, body, requests: [event], position: 0, scope: 'sent', inputKey: 'input', input, sentInput: input,
    systemPrompt: [], skills: [], toolDefinitions: [], toolIO: [], changes: [], parameters: { model: 'test-model' },
    origins: input.map((value, index) => ({ origin: 'sent', source: `input[${index}]`, requestId: event.id })),
    chain: { current: record, ancestry: [record], calls: [], issues: [] },
    sequence: { entries: [step], selected: step, latest: step, total: 1, generation: 1, prewarm: 0, laterGenerations: 0 },
    harness: { threadIds: [], relatedRuns: [], boundaries: [], executions: [] },
    requestMetrics: new Map([[event.id, metrics]]), conversationRecords: [record],
    sourceAvailable: true, truncated: false, commonPrefix: 0,
  };
  if (populated) {
    context.systemPrompt = [
      { role: 'instructions', source: 'instructions', requestId: event.id, value: body.instructions, origin: 'declaration' },
      { role: 'developer', source: 'input[0]', requestId: event.id, value: { role: 'developer', content: [{ type: 'input_text', text: 'First block' }, { type: 'input_text', text: 'Second block' }] } },
    ];
    const skillText = '- test-skill: A synthetic skill description';
    context.skills = [{ text: skillText, start: 0, end: skillText.length, requestId: event.id, source: 'instructions' }];
    context.toolDefinitions = [
      { name: 'test_namespace', isNamespace: true, source: 'tools[0]', value: {} },
      { name: 'test_tool', namespace: 'test_namespace', source: 'tools[0].tools[0]', value: { description: 'Tool description', parameters: { type: 'object', required: ['path'], properties: { path: { type: 'string', description: 'A file path', enum: ['/tmp/test'] } } } } },
    ];
    context.toolIO = [{ value: input[1], source: 'input[1]' }, { value: input[2], source: 'input[2]' }];
    context.previous = { body: {} };
    context.changes = [
      { key: 'input', kind: 'changed', before: [], after: input },
      { key: 'instructions', kind: 'added', before: undefined, after: body.instructions },
      { key: 'removed', kind: 'removed', before: 'old value', after: undefined },
    ];
    context.chain.calls = [
      { item: input[1], requestId: event.id, results: [{ value: input[2], source: 'input[2]', requestId: event.id }] },
      { item: { type: 'function_call', name: 'pending_tool', arguments: '{}' }, requestId: event.id, results: [] },
    ];
    context.harness = {
      threadIds: ['test-thread'], relatedRuns: [1],
      boundaries: [{ type: 'thread.started', id: 'cli-1', payload: { thread_id: 'test-thread' } }],
      executions: [{ event: { type: 'item.completed', payload: { output: 'CLI output' } }, item: { type: 'command_execution', status: 'completed' } }],
    };
  }
  return context;
}

test('English empty views have translated explanations, empty states and accessible labels', () => {
  setLocale('en');
  const context = fixture();
  for (const node of buildContextNodes(context)) {
    const { html } = renderContextWorkbench(context, { selectedNode: node.id });
    assert.doesNotMatch(html, han, node.id);
  }
  const overview = renderContextWorkbench(context).html;
  assert.match(overview, /No inline context fields/);
  assert.match(overview, /No previous request is retained/);
  assert.match(overview, /Unknown model/);
  assert.match(renderContextWorkbench(context, { query: 'unmatched-search' }).html, /No matching content/);
});

test('English populated views cover schema, references, diffs, skills and harness evidence', () => {
  setLocale('en');
  const context = fixture({ populated: true });
  context.legacyReplay = true;
  for (const scope of ['sent', 'linked']) {
    context.scope = scope;
    for (const node of buildContextNodes(context)) {
      if (scope === 'linked' && node.id === 'json') continue;
      const { html } = renderContextWorkbench(context, { selectedNode: node.id });
      assert.doesNotMatch(html, han, `${scope}: ${node.id}`);
    }
  }
  const tool = renderContextWorkbench(context, { selectedNode: 'definition:1' }).html;
  assert.match(tool, /<th>Parameter<\/th>/);
  assert.match(tool, /<small>Required<\/small>/);
  assert.match(tool, /Corresponding response not captured/);
  context.referencedResponse = {};
  assert.match(renderContextWorkbench(context).html, /Matched captured response/);
  assert.match(renderContextWorkbench(context, { selectedNode: 'harness' }).html, /Source references and observation limits/);
});

test('switching languages round-trips rendered chrome without mutating context', () => {
  const context = fixture({ populated: true });
  const before = structuredClone(context);
  const chinese = renderContextWorkbench(context).html;
  setLocale('en');
  assert.match(renderContextWorkbench(context).html, /Wire structure/);
  setLocale('zh-CN');
  assert.equal(renderContextWorkbench(context).html, chinese);
  assert.deepEqual(context, before);
});

test('captured prompts, tool results, descriptions, fields and paths stay literal in English', () => {
  const context = fixture({ populated: true });
  const text = '\u539f\u59cb\u8bf7\u6c42 / \u590d\u5236\u5185\u5bb9 <span data-i18n="json.copy">unchanged</span>';
  const path = '/tmp/\u641c\u7d22\u4e0a\u4e0b\u6587.json';
  const heading = '# \u4e0a\u4e0b\u6587\u603b\u89c8';
  context.input[0].content = `${heading}\n${text}`;
  context.input[1].arguments = JSON.stringify({ [text]: path });
  context.input[2].output = text;
  context.origins[0].source = path;
  context.body.previous_response_id = text;
  context.body.instructions = text;
  context.systemPrompt[0].value = text;
  context.toolDefinitions[1].name = text;
  context.toolDefinitions[1].value.description = text;
  context.toolDefinitions[1].value.parameters = { required: [text], properties: { [text]: { type: 'string', description: text, enum: [path] } } };
  context.parameters = { [text]: path };
  context.harness.executions[0].event.payload.output = text;
  const before = structuredClone(context);
  const rawJson = JSON.stringify(context.body, null, 2);
  setLocale('en');
  const userView = renderContextWorkbench(context, { selectedNode: 'input:0' });
  assert.equal(userView.selected.value, context.input[0]);
  assert.equal(userView.selected.title, heading.slice(2));
  assert.match(userView.html, /&lt;span data-i18n=&quot;json.copy&quot;&gt;/);
  assert.ok(userView.html.includes(`<code>${escape(path)}</code>`));
  for (const id of ['input:2', 'system:0', 'definition:1', 'harness']) {
    assert.ok(renderContextWorkbench(context, { selectedNode: id }).html.includes(escape(text)), id);
  }
  assert.ok(renderContextWorkbench(context, { selectedNode: 'parameters' }).html.includes(escape(path)));
  assert.ok(renderContextWorkbench(context, { selectedNode: 'json' }).html.includes(escape(rawJson)));
  assert.deepEqual(context, before);
});

test('send-size wording specifies decoded compact UTF-16 JSON, not transmitted bytes or tokens', () => {
  const context = fixture({ populated: true });
  context.body.instructions = '\u4e2d\u6587\u{1f642}';
  const length = JSON.stringify(context.body).length;
  assert.notEqual(length, Buffer.byteLength(JSON.stringify(context.body)));
  context.requestMetrics.get(context.event.id).wire_request_characters = length;
  setLocale('en');
  const html = renderContextWorkbench(context).html;
  assert.match(html, /UTF-16 characters in the decoded, compact JSON\.stringify\(body\)/);
  assert.match(html, /not actual transmitted bytes/);
  assert.match(html, /Characters are not tokens/);
  assert.ok(html.includes(`${length.toLocaleString('en')} chars`));
  setLocale('zh-CN');
  assert.match(renderContextWorkbench(context).html, /JSON\.stringify\(body\)/);
});

test('JSON counts and indices localize while keys, paths and long strings remain unchanged', () => {
  const key = '\u590d\u5236 JSON';
  const value = { [key]: ['\u539f\u59cb\u8bf7\u6c42'.repeat(70)], path: '/tmp/\u6587\u4ef6.json' };
  const before = structuredClone(value);
  const chinese = renderJsonTree(value, { openDepth: 3 });
  assert.match(chinese, /\u4e2a\u5b57\u6bb5/);
  setLocale('en');
  const html = renderJsonTree(value, { openDepth: 3 });
  assert.match(html, />2 fields</);
  assert.match(html, />1 items</);
  assert.match(html, />280 characters</);
  assert.match(html, /aria-label="Index 0"/);
  assert.match(html, /data-i18n="json.fields"/);
  assert.match(html, /data-i18n-aria-label="json.index"/);
  assert.ok(html.includes(escape(JSON.stringify([key, 0]))));
  assert.ok(html.includes(escape(JSON.stringify(key))));
  assert.ok(html.includes(escape(JSON.stringify(value.path))));
  assert.equal(jsonValueAtPath(value, [key, 0]), value[key][0]);
  setLocale('zh-CN');
  assert.equal(renderJsonTree(value, { openDepth: 3 }), chinese);
  assert.deepEqual(value, before);
});

test('lazy JSON expansion uses the current locale without rewriting source data', () => {
  const value = { nested: { values: ['\u590d\u5236\u5185\u5bb9'] } };
  const children = { innerHTML: '' };
  const node = {
    dataset: { jsonPath: JSON.stringify(['nested']), jsonLoaded: 'false' }, open: true,
    matches: (selector) => selector === '.jt-node', querySelector: () => children,
  };
  let onToggle;
  mountJsonTree({ addEventListener: (type, listener) => { onToggle = listener; } }, value);
  setLocale('en');
  onToggle({ target: node });
  assert.match(children.innerHTML, />1 items</);
  assert.doesNotMatch(children.innerHTML, han);
  assert.equal(node.dataset.jsonLoaded, 'true');
  assert.equal(jsonValueAtPath(value, ['nested', 'values', 0]), '\u590d\u5236\u5185\u5bb9');
});

test('protocol placeholders are translated but literal text and protocol data are not', () => {
  const value = { type: 'compaction', encrypted_content: '\u4e0d\u6539\u5199' };
  const before = structuredClone(value);
  setLocale('en');
  assert.doesNotMatch(readableContextText(value), han);
  assert.equal(readableContextText({ type: 'input_file' }), '[input_file: See raw fields]');
  assert.equal(readableContextText('\u590d\u5236\u5185\u5bb9'), '\u590d\u5236\u5185\u5bb9');
  assert.equal(translate('json.index', { index: '\u4e0d\u6539\u5199' }, getLocale()), 'Index \u4e0d\u6539\u5199');
  assert.deepEqual(value, before);
});
