import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRequestContext, splitContextLayers } from '../public/context-inspector.js';
import { buildContextNodes, renderContextWorkbench } from '../public/context-workbench.js';
import { directoryEntries } from '../public/context-declarations.js';
import { buildContextExport } from '../public/context-export.js';
import { measureContextComposition } from '../public/context-breakdown.js';

const request = (id, body) => ({ id, runId: 1, type: 'model.request', payload: { request_body: body } });
const tool = {
  type: 'function',
  name: 'read',
  parameters: { type: 'object', properties: { path: { type: 'string' } } }
};
const inject = (tools) => ({ type: 'additional_tools', tools });
const block = (text) => ({ role: 'developer', content: '<skills_instructions>\n' + text + '\n</skills_instructions>' });

test('linked declarations group identical occurrences, retain source offsets, inputs, usage and executions', () => {
  const skills = block('## Skills\n### Skill roots\n- r0: /tmp\n### Available skills\n- pdf: read a PDF');
  const input = [skills, inject([tool]), { type: 'function_call', name: 'read', call_id: 'a' }];
  const next = [
    skills,
    inject([{ parameters: tool.parameters, name: 'read', type: 'function' }]),
    { type: 'function_call', name: 'read', call_id: 'b' }
  ];
  const body = { previous_response_id: 'r1', tools: [tool], input: next };
  const events = [
    request('one', { input }),
    {
      id: 'response',
      runId: 1,
      type: 'model.response.completed',
      payload: { response_id: 'r1', response: { id: 'r1', output: [] } }
    },
    request('two', body)
  ];
  const context = inspectRequestContext(events, 'two', { scope: 'linked' });
  const before = JSON.stringify(buildContextExport(context));
  const nodes = buildContextNodes(context);
  const skillsList = directoryEntries(nodes, 'skills');
  assert.deepEqual(
    skillsList.map((n) => n.title),
    ['pdf']
  );
  assert.deepEqual(
    skillsList[0].locations.map((s) => s.requestId),
    ['one', 'two']
  );
  for (const loc of skillsList[0].locations)
    assert.equal(skills.content.slice(loc.start, loc.end), skillsList[0].value);
  const tools = directoryEntries(nodes, 'tools');
  assert.deepEqual(
    tools.map((n) => n.title),
    ['read']
  );
  assert.equal(tools[0].locations.length, 3);
  assert.deepEqual(
    tools[0].locations.map((s) => s.source),
    ['tools[0]', 'input[1].tools[0]', 'input[1].tools[0]']
  );
  assert.equal(directoryEntries(nodes, 'io').length, 2);
  const detail = renderContextWorkbench(context, { selectedNode: tools[0].id }).html;
  assert.match(detail, /class="cx-sources"/);
  assert.match(detail, /×3/);
  assert.equal(JSON.stringify(buildContextExport(context)), before);
  assert.deepEqual(buildContextExport(context).context.input, [...input, ...next]);
  const sent = inspectRequestContext(events, 'two');
  assert.deepEqual(buildContextExport(sent), body);
  assert.equal(directoryEntries(buildContextNodes(sent), 'skills')[0].locations.length, 1);
  const count = (data) => measureContextComposition({}, data).total;
  assert.equal(count([skills, skills]), count([skills]) * 2);
  assert.equal(count([inject([tool, tool])]), count([inject([tool])]) * 2);
});

test('schemas, namespaces and skill paths stay distinct; original containers are outside the item count', () => {
  const namespace = (name, value) => ({ type: 'namespace', name, tools: [value] });
  const body = {
    tools: [
      namespace('fs', tool),
      namespace('fs', tool),
      namespace('net', tool),
      namespace('fs', { ...tool, parameters: { type: 'string' } })
    ],
    input: [block('- pdf: Read. (file: /a)\n- pdf: Read. (file: /b)\n- pdf: Read. (file: /a)')]
  };
  const context = inspectRequestContext([request('q', body)], 'q');
  const nodes = buildContextNodes(context);
  const entries = directoryEntries(nodes, 'tools');
  assert.deepEqual(
    entries.map((n) => n.title),
    ['fs.read', 'net.read', 'fs.read']
  );
  assert.deepEqual(
    entries.map((n) => n.locations.length),
    [2, 1, 1]
  );
  assert.equal(entries[0].variant, '1/2');
  const skills = directoryEntries(nodes, 'skills');
  assert.deepEqual(
    skills.map((n) => n.locations.length),
    [2, 1]
  );
  const namespacePage = renderContextWorkbench(context, { selectedNode: 'definition:0' }).html.split(
    'class="cx-tool-links"'
  )[1];
  assert.ok(namespacePage.includes('data-context-node="definition:1"'));
  assert.ok(!namespacePage.includes('data-context-node="definition:7"'));
});

test('nested skill markup is parsed once; free-form instructions without a catalog stay accessible', () => {
  for (const text of [
    '## Skills\n### Available skills\n- pdf: read',
    '## Skills\n<available_skills>\n- pdf: read\n</available_skills>'
  ]) {
    assert.equal(splitContextLayers({ instructions: text }, [], 'input').skills.length, 1);
  }
  const instructions = '<skill>Read a PDF.</skill>';
  const context = inspectRequestContext(
    [request('q', { instructions, input: [{ role: 'developer', content: instructions }] })],
    'q'
  );
  const skills = directoryEntries(buildContextNodes(context), 'skills');
  assert.equal(skills.length, 1);
  assert.equal(skills[0].value, instructions);
  assert.equal(skills[0].locations.length, 2);
});
