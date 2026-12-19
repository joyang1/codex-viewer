import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { inspectRequestContext } from '../public/context-inspector.js';
import { buildContextNodes, renderContextWorkbench } from '../public/context-workbench.js';
import { directoryEntries } from '../public/context-declarations.js';
import { formatContextJson } from '../public/context-export.js';
import { latestFailure } from '../public/live-events.js';
import { setLocale } from '../public/i18n.js';

function inspect(body) {
  const request = { id: 'q', runId: 1, type: 'model.request', payload: { request_body: body } };
  return inspectRequestContext([request], 'q');
}

test('skill catalogs exclude usage bullets and distinguish reused file aliases by root', () => {
  const catalog = (root) => ({
    role: 'developer',
    content: [
      '<skills_instructions>', '## Skills', '### Skill roots', '- r0: ' + root, '### Available skills',
      '- docs:pdf: Read PDF (file: r0/pdf/SKILL.md)', '### How to use skills',
      '- Discovery: Check the list above', '</skills_instructions>'
    ].join('\r\n')
  });
  const body = { input: [catalog('/a'), catalog('/b'), catalog('/a')] };
  const before = JSON.stringify(body, null, 2);
  const context = inspect(body);
  const skills = directoryEntries(buildContextNodes(context), 'skills');
  assert.deepEqual(skills.map(n => [n.title, n.locations.length]), [['docs:pdf', 2], ['docs:pdf', 1]]);
  assert.deepEqual(skills.map(n => n.variant), ['1/2', '2/2']);
  const byOccurrence = renderContextWorkbench(context, { query: 'input[2].content' }).html;
  assert.ok(byOccurrence.includes('data-context-node="' + skills[0].id + '"'));
  for (const [i, skill] of skills.entries()) {
    assert.equal(body.input[i].content.slice(skill.start, skill.end), skill.value);
    const reader = renderContextWorkbench(context, { selectedNode: skill.id }).html.split('<article')[1];
    assert.ok(reader.includes(i ? '/b' : '/a'));
  }
  assert.equal(formatContextJson(context), before);
});

test('tool definitions are not calls and malformed schema fields do not hide the raw declaration', () => {
  const tool = { type: 'function', name: 'read', description: { text: 'a <b> description' },
    parameters: { required: true, properties: { field: null } } };
  const body = { input: [{ type: 'additional_tools', tools: [tool] }] };
  const context = inspect(body);
  assert.doesNotMatch(renderContextWorkbench(context).html, />工具调用<\/span>/);
  assert.match(renderContextWorkbench(context, { selectedNode: 'group:tools' }).html, /a &lt;b&gt; description/);
  const detail = renderContextWorkbench(context, { selectedNode: 'definition:0' }).html;
  assert.match(detail, /class="cx-raw"/);
  assert.match(detail, /&quot;field&quot;: null/);
  assert.equal(formatContextJson(context), JSON.stringify(body, null, 2));
});

test('unavailable neighboring bodies and null output items do not block the selected raw JSON', (t) => {
  const request = (id, body) => ({ id, runId: 1, type: 'model.request', payload: { request_body: body } });
  const body = { model: 'fixture', input: ['prompt'] };
  const context = inspectRequestContext([
    request('before'), request('selected', body),
    { id: 'response', runId: 1, type: 'model.response.completed', payload: { response: { output: [null] } } },
    request('after')
  ], 'selected');
  t.after(() => setLocale('zh-CN', { persist: false }));
  for (const [locale, label] of [['zh-CN', '请求体不可用'], ['en', 'Request body unavailable']]) {
    setLocale(locale, { persist: false });
    const { html } = renderContextWorkbench(context, { selectedNode: 'json' });
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, /data-context-(?:request|latest)="(?:before|after)"/);
    assert.match(html, /class="cx-full-json"/);
    assert.equal(formatContextJson(context), JSON.stringify(body, null, 2));
  }
});

test('English lineage warnings localize the viewer message, not the captured ID or JSON', (t) => {
  setLocale('en', { persist: false });
  t.after(() => setLocale('zh-CN', { persist: false }));
  const body = { previous_response_id: '原文<id>', input: [{ type: 'item_reference', id: 'ref' }] };
  const context = inspect(body);
  const { html } = renderContextWorkbench(context, { selectedNode: 'json' });
  assert.doesNotMatch(html, /未找到可安全关联|未展开的服务端/);
  assert.match(html, /Incomplete lineage:[^<]*原文&lt;id&gt;/);
  assert.equal(formatContextJson(context), JSON.stringify(body, null, 2));
});

test('run alerts follow actual turn and session boundaries, including late socket errors', () => {
  const events = [{ type: 'session.request', runId: 1 }];
  const failure = { type: 'turn.failed', category: 'system', runId: 1, payload: { error: { message: 'failed' } } };
  events.push(failure);
  assert.equal(latestFailure(events), failure);
  events.push({ type: 'turn.started', runId: 1 });
  assert.equal(latestFailure(events), null);
  const socket = { type: 'network.ws.error', runId: 1 };
  events.push(socket);
  assert.equal(latestFailure(events), socket);
  for (const type of ['session.stopped', 'session.interrupted', 'session.completed']) {
    const ended = [...events, { type, runId: 1 }];
    assert.equal(latestFailure(ended), null);
    for (const late of [socket, failure, { type: 'model.response.error', runId: 1 }, { type: 'session.failed', runId: 1 }]) {
      assert.equal(latestFailure([...ended, late]), null, type + ' then ' + late.type);
    }
    const next = { type: 'session.failed', runId: 2 };
    assert.equal(latestFailure([...ended, { type: 'session.request', runId: 2 }, next, socket]), next);
    assert.equal(latestFailure([ended.at(-1), next]), next);
  }
  const rejected = { type: 'session.start_failed', runId: null, category: 'error' };
  assert.equal(latestFailure([...events, rejected]), rejected);
  assert.equal(latestFailure([...events, rejected, { type: 'session.request', runId: 2 }, socket]), null);
});

const browserModule = process.env.I18N_PLAYWRIGHT_PATH;
test('isolated trace widgets', { skip: !browserModule }, async (t) => {
  const { chromium } = await import(pathToFileURL(browserModule).href);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://audit.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div></div><ul id="eventList" class="event-list"></ul>' });
    if (!/^\/(json-tree|i18n|live-events)\.js$|^\/(styles|workbench|context-workbench)\.css$/.test(url.pathname)) return route.abort();
    return route.fulfill({ contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: await readFile(new URL('../public' + url.pathname, import.meta.url)) });
  });
  await page.goto('http://audit.test/');
  await t.test('a closed parent retains expanded descendants across refresh, until Collapse all', async () => {
    const state = await page.evaluate(async () => {
      const { mountJsonTree } = await import('/json-tree.js');
      const value = { input: [{ text: 'x'.repeat(500) }] };
      const root = document.querySelector('div');
      let tree = mountJsonTree(root, value, { openPaths: new Set(['[]']) });
      await tree.expandAll();
      root.querySelector('.jt-children .jt-node').open = false;
      const paths = [...tree.snapshot()];
      const next = root.cloneNode(false);
      root.replaceWith(next);
      tree = mountJsonTree(next, value, { openPaths: tree.snapshot() });
      const restored = [...tree.snapshot()];
      tree.expandLevel();
      const text = next.querySelector('.jt-string-content')?.textContent;
      tree.collapseAll();
      tree.expandLevel();
      return { paths, restored, text, reopened: [...tree.snapshot()] };
    });
    assert.deepEqual(state.restored, state.paths);
    assert.equal(state.text, JSON.stringify('x'.repeat(500)));
    assert.deepEqual(state.reopened, ['[]']);
  });
  await t.test('manual scroll holds through appends and eviction; following resumes at the end', async () => {
    for (const css of ['styles', 'workbench', 'context-workbench']) await page.addStyleTag({ url: '/' + css + '.css' });
    const positions = await page.evaluate(async () => {
      const { virtualEvents } = await import('/live-events.js');
      const list = document.querySelector('#eventList');
      list.style.height = '320px';
      const events = Array.from({ length: 600 }, (_, i) => ({ id: 'row-' + i }));
      const row = event => Object.assign(document.createElement('li'), { className: 'event-item', textContent: event.id });
      function render(data) {
        virtualEvents(list, data, row, data.at(-1).id, true);
        return list.scrollTop;
      }
      render(events.slice(0, 500));
      list.scrollTop = 1040;
      list.dispatchEvent(new Event('scroll'));
      const appended = render(events.slice(0, 501));
      const evicted = render(events.slice(3, 502));
      list.scrollTop = list.scrollHeight;
      render(events);
      return [appended, evicted, list.scrollHeight - list.scrollTop - list.clientHeight, list.querySelectorAll('.event-item').length];
    });
    assert.deepEqual(positions.slice(0, 3), [1040, 728, 0]);
    assert.ok(positions[3] < 30);
  });
});
