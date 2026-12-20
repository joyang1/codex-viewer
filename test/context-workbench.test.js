import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRequestContext } from '../public/context-inspector.js';
import { buildContextNodes, capturedImages, readableContextText, renderContextWorkbench } from '../public/context-workbench.js';

const request = (id, body) => ({ id, runId: 1, type: 'model.request', payload: { request_body: body } });
const skill = '<skills_instructions>\n## Skills\n- inspect: Read project files. (file: /skills/inspect.md)\n- debug: Debug a failing test.\n</skills_instructions>';
const body = {
  instructions: '## Base rules\nKeep the user informed.',
  input: [
    { type: 'additional_tools', role: 'developer', tools: [{ type: 'namespace', name: 'functions', tools: [
      { type: 'function', name: 'read_file', description: 'Read a file.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'File path' } }, required: ['path'] } }
    ] }] },
    { role: 'developer', content: [{ type: 'input_text', text: skill }] },
    { role: 'user', content: 'Inspect project' },
    { type: 'function_call', name: 'read_file', call_id: 'c1', arguments: '{"path":"README.md"}' },
    { type: 'function_call_output', call_id: 'c1', output: 'Project documentation' }
  ]
};
const context = () => inspectRequestContext([request('a', body)], 'a');

test('inspector keeps calls and categorized context in one navigation pane', () => {
  const { html } = renderContextWorkbench(context());
  const navigation = html.indexOf('class="cx-navigation"');
  const calls = html.indexOf('class="cx-call-list"');
  const directory = html.indexOf('class="cx-directory"');
  const reader = html.indexOf('class="cx-context"');
  assert.ok(navigation < calls && calls < directory && directory < reader);
  assert.equal((html.match(/class="cx-reader"/g) || []).length, 1);
  for (const group of ['system', 'skills', 'tools']) assert.ok(html.includes(`data-context-group="${group}"`));
});

test('lineage and audit use wire numbering, distinct from generation numbering', () => {
  const events = [
    request('warm', { generate: false, input: [] }),
    { id: 'warm-output', runId: 1, type: 'model.response.completed', payload: { response: { id: 'warm-response', output: [] } } },
    request('generate', { previous_response_id: 'warm-response', input: [{ role: 'user', content: 'Hello' }] })
  ];
  const inspected = inspectRequestContext(events, 'generate', { scope: 'linked' });
  const overview = renderContextWorkbench(inspected).html;
  assert.match(overview, /生成请求 1/);
  assert.match(overview, /网络请求 1 \+ 输出/);
  assert.match(overview, /网络请求 2 · 当前/);
  const history = renderContextWorkbench(inspected, { selectedNode: 'history' }).html;
  assert.match(history, /data-context-request="warm">网络请求 1<\/button>/);
  assert.match(history, /data-context-request="generate">网络请求 2<\/button>/);
});

test('mobile directory can collapse without removing navigation controls', () => {
  const { html } = renderContextWorkbench(context(), { directoryOpen: false });
  assert.match(html, /<details class="cx-directory" >/);
  assert.match(html, /<summary>上下文目录<\/summary>/);
  assert.match(html, /id="contextNodeSearch"/);
  assert.match(html, /data-context-request="a"/);
});

test('additional_tools namespaces are exposed with exact source paths, not as system prose', () => {
  const result = context();
  assert.equal(result.systemPrompt.length, 2);
  assert.deepEqual(result.toolDefinitions.map((entry) => entry.name), ['functions', 'functions.read_file']);
  assert.equal(result.toolDefinitions[1].source, 'input[0].tools[0].tools[0]');
  assert.equal(result.toolDefinitions[1].value, body.input[0].tools[0].tools[0]);
});

test('skill catalog nodes retain exact text spans and raw input order', () => {
  const nodes = buildContextNodes(context());
  const entries = nodes.filter((node) => node.catalog);
  assert.deepEqual(entries.map((node) => node.title), ['inspect', 'debug']);
  assert.equal(entries[0].value, skill.slice(entries[0].start, entries[0].end));
  assert.equal(entries[0].source, 'input[1].content[0].text');
  assert.deepEqual(nodes.filter((node) => node.group === 'input').map((node) => node.value), body.input);
});

test('reader shows complete text, parameter table and tool call pairing without a modal', () => {
  const tool = renderContextWorkbench(context(), { selectedNode: 'definition:1' }).html;
  assert.match(tool, /<table class="cx-schema">/);
  assert.match(tool, /必填/);
  assert.match(tool, /File path/);
  const result = renderContextWorkbench(context(), { selectedNode: 'input:4' }).html;
  assert.match(result, /Project documentation/);
  assert.match(result, /call_id: c1/);
  assert.match(result, /data-context-node="input:3"/);
  const long = 'Long prompt. '.repeat(1000);
  const full = inspectRequestContext([request('long', { instructions: long })], 'long');
  assert.ok(renderContextWorkbench(full, { selectedNode: 'system:0' }).html.includes(long));
});

test('untrusted prompt and tool metadata are escaped in text and attributes', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const result = inspectRequestContext([request('" onclick="bad', { instructions: hostile, tools: [{ name: hostile, description: hostile }] })], '" onclick="bad');
  for (const selectedNode of ['overview', 'system:0', 'definition:0']) {
    const html = renderContextWorkbench(result, { selectedNode, query: '" onfocus="bad' }).html;
    assert.ok(!html.includes('<img'));
    assert.ok(!html.includes(' onclick="bad'));
    assert.ok(!html.includes(' onfocus="bad'));
  }
});

test('changes preserve before/after values and are not mislabeled as added input', () => {
  const result = inspectRequestContext([request('a', { input: ['old'] }), request('b', { input: ['replacement'] })], 'b');
  const html = renderContextWorkbench(result, { selectedNode: 'change:0' }).html;
  assert.match(html, /上一请求/);
  assert.match(html, /replacement/);
  assert.match(html, /old/);
  assert.equal(buildContextNodes(result).find((node) => node.id === 'input:0').unchanged, false);
});

test('empty requests, missing selections and multimodal input remain inspectable', () => {
  const empty = inspectRequestContext([request('a', { input: [] })], 'a');
  assert.equal(renderContextWorkbench(empty, { selectedNode: 'missing' }).selected.id, 'overview');
  assert.match(renderContextWorkbench(empty).html, /没有内联输入/);
  assert.match(readableContextText({ type: 'input_image', image_url: 'data:image/png;base64,secret' }), /原始字段/);
  assert.ok(!readableContextText({ type: 'reasoning', encrypted_content: 'secret' }).includes('secret'));
});

test('developer content blocks keep their individual sources and full parent message', () => {
  const value = { role: 'developer', content: [{ type: 'input_text', text: skill }, { type: 'input_text', text: '<permissions instructions>Read only</permissions>' }] };
  const inspected = inspectRequestContext([request('a', { input: [value] })], 'a');
  const nodes = buildContextNodes(inspected);
  assert.equal(nodes.find((node) => node.id === 'system:0').value, value);
  assert.equal(nodes.find((node) => node.id === 'system:0:1').source, 'input[0].content[1]');
  assert.match(renderContextWorkbench(inspected, { selectedNode: 'system:0:1' }).html, /Read only/);
});

test('instruction layers keep raw sources while the registry tracks removals and re-additions in order', () => {
  const notice = (verb = '') => `<tools>\n${verb}deferred tool namespaces:\n- mcp__rea: Inspect\n</tools>`;
  const developer = content => ({ role: 'developer', content });
  const base = { input: [
    developer('Core rules'),
    developer([skill, '<permissions instructions>Read only</permissions instructions>',
      '<tools>\nDeferred tool namespaces:\n- docs: Read\n- code\n</tools>'].map(text => ({ type: 'input_text', text }))),
    developer('<multi_agent_role>Review</multi_agent_role>'),
    developer('<multi_agent_mode>Default</multi_agent_mode>'),
    developer(notice('Added ')), developer(notice('Removed '))
  ] };
  const delta = { previous_response_id: 'response', input: [developer(notice('Added '))] };
  const events = [request('base', base), { id: 'completed', runId: 1, type: 'model.response.completed',
    payload: { response: { id: 'response', output: [] } } }, request('delta', delta)];
  const original = structuredClone(events);
  const linked = inspectRequestContext(events, 'delta', { scope: 'linked' });
  const nodes = buildContextNodes(linked);
  const layer = group => nodes.filter(node => node.group === group);
  assert.deepEqual(layer('system').map(n => n.value), [base.input[0]]);
  assert.deepEqual(layer('permissions').map(n => n.source), ['input[1].content[1]']);
  assert.equal(layer('agents').length, 2);
  assert.equal(layer('skills').filter(n => n.catalog).length, 2);
  assert.deepEqual(layer('registry').map(n => n.action), ['initial', 'add', 'remove', 'restore']);
  assert.deepEqual(layer('registry')[0].names, ['docs', 'code']);
  assert.deepEqual(layer('registry').map(n => n.inputIndex), [1, 4, 5, 6]);
  assert.deepEqual(layer('registry').map(n => n.requestId), ['base', 'base', 'base', 'delta']);
  assert.equal(layer('registry').at(-1).source, 'input[0]');
  assert.equal(layer('registry').at(-1).value, delta.input[0]);
  assert.deepEqual(layer('input').map(n => n.value), [...base.input, ...delta.input]);
  const sent = inspectRequestContext(events, 'delta');
  assert.deepEqual(buildContextNodes(sent).filter(n => n.action).map(n => n.action), ['add']);
  const reset = inspectRequestContext([...events, request('fresh', { input: delta.input })], 'fresh', { scope: 'linked' });
  assert.deepEqual(buildContextNodes(reset).filter(n => n.action).map(n => n.action), ['add']);
  assert.deepEqual(events, original);
});

test('registry does not count quoted notices, tool definitions, results or unmarked text as changes', () => {
  const text = '<tools>Added deferred tool namespaces:\n- mcp__sample: Example</tools>';
  const input = [
    { role: 'user', content: text },
    { role: 'developer', content: 'An example: ' + text },
    { type: 'function_call_output', output: text },
    { type: 'additional_tools', role: 'developer', tools: [{ name: 'read' }] },
    { role: 'developer', content: '<tools>Example <img src=x onerror=bad></tools>' }
  ];
  const inspected = inspectRequestContext([request('m', { input })], 'm');
  const { html, nodes } = renderContextWorkbench(inspected, { selectedNode: 'group:registry' });
  assert.deepEqual(nodes.filter(n => n.action).map(n => n.action), ['notice']);
  assert.equal(nodes.filter(n => n.group === 'tools').length, 1);
  assert.doesNotMatch(html, /<img/);
});

test('one developer input with two registry notices shows both exact paths in the same row', () => {
  const content = ['Added', 'Removed'].map(verb => ({
    type: 'input_text', text: '<tools>' + verb + ' deferred tool namespaces:\n- demo: Read\n</tools>'
  }));
  const input = [{ type: 'message', role: 'developer', content }];
  for (const scope of ['linked', 'sent']) {
    const view = inspectRequestContext([request('a', { input })], 'a', { scope });
    const list = renderContextWorkbench(view).html.split('<ol class="cx-sequence">')[1].split('</ol>')[0];
    assert.equal((list.match(/<li /g) || []).length, 1);
    assert.match(list, /新增声明[\s\S]*input\[0\]\.content\[0\][\s\S]*移除声明[\s\S]*input\[0\]\.content\[1\]/);
    assert.deepEqual(view.input, input);
  }
});

test('a deferred namespace after a tool result keeps its actual wire source on later turns', () => {
  const result = { type: 'custom_tool_call_output', call_id: 'probe', output: 'ok' };
  const declaration = { role: 'developer', content: '<tools>Added deferred tool namespaces:\n- mcp__rea: Inspect\n</tools>' };
  const done = id => ({ id, runId: 1, type: 'model.response.completed', payload: { response: { id, output: [] } } });
  for (const together of [true, false]) {
    const events = [
      request('first', { input: together ? [] : [result] }), done('a'),
      request('second', { previous_response_id: 'a', input: together ? [result, declaration] : [declaration] }), done('b'),
      request('third', { previous_response_id: 'b', input: [{ role: 'user', content: 'continue' }] })
    ];
    const view = inspectRequestContext(events, 'third', { scope: 'linked' });
    const { html, nodes } = renderContextWorkbench(view);
    const row = html.split('<ol class="cx-sequence">')[1].split('</ol>')[0];
    assert.match(row, /新增声明 · mcp__rea[\s\S]*请求 02 · 历史输入/);
    assert.equal(view.sentInput.length, 1);
    assert.equal(view.input[1], declaration);
    const entry = nodes.find(n => n.group === 'registry');
    for (const selectedNode of ['input:1', entry.id]) {
      const detail = renderContextWorkbench(view, { selectedNode }).html;
      assert.equal(detail.includes('同一请求中，工具回传在前'), together);
      assert.match(detail, /这条声明不代表调用了列出的工具/);
    }
  }
});

test('one tools block keeps distinct additions and removals in source order without splitting the input', () => {
  for (const [reversed, suffix] of [[false, ' deferred tool namespaces'], [true, ' deferred tool namespaces'], [true, '']]) {
    const add = 'Added' + suffix + ':\n- alpha: Inspect\n- beta: Read';
    const remove = 'Removed' + suffix + ':\n- gamma: Old';
    const sections = reversed ? [remove, add] : [add, remove];
    const text = '<tools>\n' + sections.join('\n') + '\n</tools>';
    const input = [{ role: 'developer', content: [{ type: 'input_text', text }] }];
    const body = { input };
    const original = structuredClone(body);
    for (const scope of ['linked', 'sent']) {
      const view = inspectRequestContext([request('mixed', body)], 'mixed', { scope });
      const nodes = buildContextNodes(view);
      const changes = nodes.filter(node => node.group === 'registry');
      assert.deepEqual(changes.map(node => node.action), reversed ? ['remove', 'add'] : ['add', 'remove']);
      assert.deepEqual(changes.find(node => node.action === 'add').names, ['alpha', 'beta']);
      assert.deepEqual(changes.find(node => node.action === 'remove').names, ['gamma']);
      assert.equal(new Set(changes.map(node => node.id)).size, 2);
      assert.deepEqual(changes.map(node => text.slice(node.start, node.end)), sections);
      assert.deepEqual(changes.map(node => node.value), sections);
      assert.deepEqual(nodes.filter(node => node.group === 'input').map(node => node.value), input);
      assert.ok(changes.every(node => node.inputIndex === 0 && node.requestId === 'mixed' && node.source === 'input[0]'));
      assert.equal(view.requestMetrics.get('mixed').context_input_items, 1);
      assert.deepEqual(view.body, original);
    }
  }
});

test('mixed changes track restorations across blocks and referenced requests, not quoted text', () => {
  const content = '<tools>\r\nRemoved deferred tool namespaces:\r\n- alpha\r\nAdded deferred tool namespaces:\r\n- beta: Removed deferred tool namespaces:\r\n</tools>';
  const restore = '<tools>Added deferred tool namespaces:\n- alpha: Restored\n</tools>';
  const first = request('first', { input: [
    { role: 'user', content }, { role: 'developer', content: [
      { type: 'input_text', text: '<permissions>Rules</permissions>' }, { type: 'input_text', text: content }
    ] }
  ] });
  const second = request('second', { previous_response_id: 'response', input: [{ role: 'developer', content: restore }] });
  const sequence = [first, { id: 'done', type: 'model.response.completed', runId: 1,
    payload: { response: { id: 'response', output: [] } } }, second];
  const changes = scope => buildContextNodes(inspectRequestContext(sequence, 'second', { scope }))
    .filter(node => node.group === 'registry');
  const linked = changes('linked');
  assert.deepEqual(linked.map(node => node.action), ['remove', 'add', 'restore']);
  assert.deepEqual(linked.map(node => node.names), [['alpha'], ['beta'], ['alpha']]);
  assert.deepEqual(linked.map(node => node.source), ['input[1].content[1]', 'input[1].content[1]', 'input[0]']);
  assert.deepEqual(changes('sent').map(node => node.action), ['add']);
});

test('reasoning previews show only provided public summaries, not encrypted fields', () => {
  const item = { type: 'reasoning', encrypted_content: 'opaque', summary: [{ type: 'summary_text', text: 'Public summary' }] };
  assert.equal(readableContextText(item), 'Public summary');
  const encrypted = readableContextText({ ...item, summary: [] });
  assert.match(encrypted, /加密/);
  assert.doesNotMatch(encrypted, /opaque/);
  assert.doesNotMatch(readableContextText({ type: 'reasoning' }), /加密/);
});

test('custom tool calls and outputs have a dedicated input history view', () => {
  const input = [{ type: 'custom_tool_call', name: 'exec', call_id: 'a', input: 'ls' }, { type: 'custom_tool_call_output', call_id: 'a', output: 'README.md' }];
  const inspected = inspectRequestContext([request('a', { input })], 'a');
  assert.equal(inspected.toolIO.length, 2);
  assert.equal(buildContextNodes(inspected).filter((node) => node.group === 'io').length, 2);
  assert.match(renderContextWorkbench(inspected, { selectedNode: 'io:1' }).html, /README.md/);
});

test('PDF page images keep their original source and only inline safe raster data', () => {
  const image = 'data:image/png;base64,aGVsbG8=';
  const value = { type: 'custom_tool_call_output', call_id: 'pdf', output: [
    { type: 'input_text', text: 'Rendered page' }, { type: 'input_image', image_url: image },
    { type: 'input_image', image_url: 'https://example.com/private.png' },
    { type: 'input_image', image_url: 'data:image/svg+xml;base64,aGVsbG8=' },
  ] };
  assert.deepEqual(capturedImages(value, 'input[0]').map((entry) => entry.url), [image, null, null]);
  const c = inspectRequestContext([request('pdf', { previous_response_id: 'missing', input: [value] })], 'pdf', { scope: 'linked' });
  const html = renderContextWorkbench(c, { selectedNode: 'input:0' }).html;
  assert.match(html, /input\[0\]\.output\[1\]/);
  assert.match(html, /<img src="data:image\/png;base64,aGVsbG8="/);
  assert.ok(!html.includes('<img src="https:'));
  assert.match(html, /data-incomplete="true"/);
  assert.equal(c.input[0], value);
});
