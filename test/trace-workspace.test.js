import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { inspectRequestContext } from '../public/context-inspector.js';
import { contextSelectionId, conversationTraceEvents, previousTurnContext } from '../public/conversation-trace.js';
import { injectCodexBaseUrl } from '../src/live/direct-proxy.js';

const thread = '01234567-89ab-cdef-0123-456789abcdef';
const request = {
  id: 'q',
  runId: 1,
  type: 'model.request',
  payload: {
    transport_request_id: 'exchange',
    request_body: { model: 'fixture', input: [{ role: 'user', content: 'hello' }] }
  }
};
const usage = { id: 'usage', runId: 1, type: 'native.context', payload: { thread_id: thread, used_tokens: 321 } };

test('a native token_count keeps an untagged request only with unambiguous run ownership', () => {
  const start = { id: 'start', type: 'thread.started', runId: 1, payload: { thread_id: thread } };
  const events = [start, request, usage];
  assert.equal(inspectRequestContext(events, usage.id).event, request);
  assert.equal(inspectRequestContext([request, { ...usage, runId: 2 }], usage.id), null);
  assert.equal(
    inspectRequestContext(
      events.map((e) => ({ ...e, runId: 0 })),
      usage.id
    ),
    null
  );
  const other = { ...start, id: 'other', payload: { thread_id: 'another' } };
  assert.equal(inspectRequestContext([start, request, other, usage], usage.id), null);
  assert.equal(contextSelectionId([start, request, other, usage], usage.id, true), usage.id);
  assert.equal(inspectRequestContext([start, request, { ...usage, type: 'model.response.completed' }], usage.id), null);
});

test('timeline events do not switch the inspector away from a request, or hide a broken next input', () => {
  const late = { id: 'late', runId: 1, type: 'network.response', request_id: 'unrelated' };
  const events = [request, usage, late];
  assert.equal(contextSelectionId(events, 'late', true), 'q');
  assert.equal(contextSelectionId(events, 'late', false), 'late');
  const bad = { id: 'bad', type: 'network.request', runId: 1, body_json_truncated: true };
  assert.equal(contextSelectionId([...events, bad, usage], usage.id, true), 'bad');
  const next = { id: 'next', runId: 2, type: 'session.request' };
  assert.equal(contextSelectionId([...events, next], next.id, true), next.id);
});

test('resuming holds the last generation through startup and prewarm, not across conversations', () => {
  const previous = { run_id: 1 };
  const pendingTurn = { run_id: 2 };
  const conversation = { native_thread_id: thread, turns: [previous], pendingTurn };
  const events = [request, usage, { id: 'start', type: 'session.request', runId: 2, payload: { thread_id: thread } }];
  const hold = (chat = conversation) => previousTurnContext(conversationTraceEvents(events, chat), chat);
  const retained = { id: request.id, turn: 1, waiting: true };
  assert.deepEqual(hold(), retained);
  events.push({ id: 'warm', runId: 2, type: 'model.request', payload: { request_body: { generate: false } } });
  events.push({ id: 'warm-done', runId: 2, type: 'model.response.completed' });
  assert.deepEqual(hold(), retained);
  assert.deepEqual(hold({ ...conversation, pendingTurn: null, turns: [previous, { ...pendingTurn, interrupted: true }] }),
    { ...retained, waiting: false });
  assert.equal(hold({ turns: [], pendingTurn }), null);
  assert.equal(hold({ ...conversation, native_thread_id: '11234567-89ab-cdef-0123-456789abcdef' }), null);
  events.push({ id: 'actual', runId: 2, type: 'model.request', payload: { request_body: { input: ['new'] } } });
  assert.equal(hold(), null);
  assert.equal(contextSelectionId(events, request.id, false), request.id);
  events.pop();
  events.push({ id: 'clipped', runId: 2, type: 'network.request', body_truncated: true });
  assert.equal(hold(), null);
});

test('a confirmed CLI thread keeps the call list across runs without replaying old input', () => {
  const start = (runId, thread_id) => ({
    id: 'thread-' + runId, runId, stream: 'stdout', type: 'thread.started', payload: { thread_id }
  });
  const second = { id: 'q2', runId: 2, type: 'model.request', payload: { request_body: { input: ['new'] } } };
  const events = [start(1, thread), request, start(2, thread), second];
  const inspect = () => inspectRequestContext(events, second.id, { scope: 'linked' });
  assert.deepEqual(inspect().requests, [request, second]);
  assert.deepEqual(inspect().input, ['new']);
  assert.deepEqual(inspect().chain.ancestry.map(record => record.event.id), ['q2']);
  assert.equal(inspect().requestMetrics.has(request.id), true);
  events.push({ id: 'conflict', runId: 1, type: 'model.response.completed', payload: { thread_id: 'other' } });
  assert.deepEqual(inspect().requests, [second]);
  events.splice(0, 1, start(1, 'other'));
  assert.deepEqual(inspect().requests, [second]);
});

test('the specified CLI executable receives the proxy override, not unrelated commands', () => {
  const options = { inferenceOnly: true, codexBin: '/tmp/CLI tools/local-codex' };
  const base = 'http://127.0.0.1:39999/_cv/3';
  assert.match(injectCodexBaseUrl("'/tmp/CLI tools/local-codex' exec --json", base, options), /openai_base_url=/);
  assert.equal(injectCodexBaseUrl('npm test', base, options), 'npm test');
  const original = 'codex -c openai_base_url=\'"http://example.test"\' exec --json';
  assert.equal(injectCodexBaseUrl(original, base, options), original);
});

const playwright = process.env.I18N_PLAYWRIGHT_PATH;
test(
  'workspace: inspect real HTTP capture after delayed rollout usage, reload and resume',
  {
    skip: !playwright,
    timeout: 50000
  },
  async (t) => {
    const { chromium } = await import(pathToFileURL(playwright).href);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-trace-ui-'));
    const sessions = path.join(root, 'sessions');
    const configPath = path.join(root, 'config.toml');
    const bin = path.join(root, 'codex');
    const requests = [];
    let releaseResume;
    const resumeGate = new Promise(resolve => { releaseResume = resolve; });
    const upstream = http.createServer(async (req, res) => {
      if (req.url === '/wait-for-inspector') {
        await resumeGate;
        res.end();
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'resp_' + requests.length, status: 'completed', output: [] }));
    });
    let browser, service;
    t.after(async () => {
      releaseResume();
      await browser?.close();
      if (service) {
        service.stopRunner();
        service.closeSockets();
        await service.stopProxy();
        service.server.closeAllConnections();
        await new Promise((resolve) => service.server.close(resolve));
      }
      upstream.closeAllConnections();
      await new Promise((resolve) => upstream.close(resolve));
      await fs.rm(root, { recursive: true, force: true });
    });
    await fs.mkdir(sessions);
    await fs.writeFile(configPath, 'model="fixture"\n');
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const origin = 'http://127.0.0.1:' + upstream.address().port;
    // No proxy address in the fixture. The viewer has to inject its own command-line option.
    await fs.writeFile(
      bin,
      [
        '#!/usr/bin/env node',
        'const emit = e => console.log(JSON.stringify(e));',
        'const thread_id = ' + JSON.stringify(thread) + ';',
        'emit({type:"thread.started",thread_id});',
        'emit({type:"turn.started"});',
        'const base=JSON.parse(process.argv.find(x=>x.startsWith("openai_base_url=")).split("=")[1]);',
        'if(new URL(base).hostname!=="127.0.0.1") throw Error("Fixture only uses loopback");',
        'const body={model:"fixture",instructions:"Use the supplied source.",tools:[{type:"function",name:"read_file"}],input:[',
        ' {role:"developer",content:"<skills_instructions>\\n- pdf: Inspect documents\\n</skills_instructions>"},',
        ' {role:"user",content:process.argv.at(-1)}]};',
        'const ready = process.argv.includes("resume") ? fetch("' + origin + '/wait-for-inspector") : Promise.resolve();',
        'ready.then(()=>fetch(base+"/responses",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}))',
        '.then(r=>r.json()).then(()=>{',
        ' emit({type:"item.completed",item:{type:"agent_message",text:"Local reply"}});',
        ' emit({type:"turn.completed",usage:{input_tokens:300,output_tokens:21}});',
        '});'
      ].join('\n'),
      { mode: 0o700 }
    );
    const moduleUrl = process.env.CONTEXT_VIEWER_ENTRY
      ? pathToFileURL(process.env.CONTEXT_VIEWER_ENTRY).href
      : '../src/live-server.js';
    const { startServer } = await import(moduleUrl);
    service = await startServer({
      port: 0,
      options: {
        codexHome: root,
        configPath,
        codexBin: bin,
        workdir: root,
        openAiOrigin: origin,
        chatgptOrigin: origin
      }
    });
    const url = 'http://127.0.0.1:' + service.server.address().port;
    for (const resource of [
      '/vendor/xterm/lib/xterm.mjs',
      '/vendor/xterm-addon-fit/lib/addon-fit.mjs',
      '/vendor/xterm/css/xterm.css'
    ]) {
      const asset = await fetch(url + resource);
      assert.match(asset.headers.get('content-type'), resource.endsWith('css') ? /text\/css/ : /javascript/, resource);
      await asset.arrayBuffer();
    }
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({
      viewport: { width: 1360, height: 830 },
      locale: 'zh-CN',
      reducedMotion: 'reduce'
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('codex-viewer.locale', 'zh-CN');
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.copied = text;
          }
        }
      });
    });
    const trace = page.locator('.app-tab[data-app-tab="visualization"]');
    const workspace = page.locator('.app-tab[data-app-tab="input"]');
    const active = page.locator('.cx-call[aria-pressed="true"]');
    const settle = () =>
      page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      );
    const check = async (id, body) => {
      await settle();
      assert.equal(
        await active.getAttribute('data-context-request', { timeout: 1500 }).catch(() => null),
        id,
        'Captured model.request must remain inspectable: ' +
          (await page.locator('#contextInspector').innerText()).slice(0, 160)
      );
      assert.equal(await active.isVisible(), true);
      assert.equal(await page.locator('.cx-reader').isVisible(), true);
      await page.locator('[data-context-scope="sent"]').click();
      await page.locator('[data-context-json="copy"]').click();
      assert.deepEqual(await page.evaluate(() => JSON.parse(window.copied)), body);
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
    };
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector('#workspaceGuard').dataset.state === 'ready');
    let previousId;
    for (let i = 1; i <= 2; i++) {
      await page.locator('#task').fill('Read section ' + i);
      await page.locator('#runTask').click();
      if (i === 2) {
        await page.waitForFunction(() => document.querySelector('.pending [data-tool-activity-run="2"]'));
        await trace.click();
        await check(previousId, requests[0]);
        assert.equal(requests.length, 1);
        assert.match(await page.locator('.cx-handoff').innerText(), /第 1 轮/);
        if (process.env.UI_SCREENSHOT_DIR) {
          await page.screenshot({ path: path.join(process.env.UI_SCREENSHOT_DIR, 'trace-during-query.png') });
        }
        await page.reload();
        await page.waitForFunction(() => document.querySelector('.pending [data-tool-activity-run="2"]'));
        await trace.click();
        await check(previousId, requests[0]);
        assert.match(await page.locator('.cx-handoff').innerText(), /第 1 轮/);
        releaseResume();
        await page.waitForFunction(id =>
          document.querySelector('.cx-call[aria-pressed="true"]')?.dataset.contextRequest !== id &&
          document.querySelectorAll('.cx-call').length === 2, previousId);
        assert.equal(await page.locator('.cx-handoff').isVisible(), false);
      }
      await page.waitForFunction(
        (n) => document.querySelectorAll('.role-assistant:not(.role-pending)').length === n,
        i
      );
      await trace.click();
      await page.locator('.cx-call').first().waitFor();
      const file = path.join(sessions, 'rollout-' + thread + '.jsonl');
      await fs.writeFile(
        file,
        [
          { type: 'session_meta', payload: { id: thread } },
          {
            type: 'event_msg',
            payload: {
              type: 'token_count',
              info: { last_token_usage: { total_tokens: 321 + i }, model_context_window: 100000 }
            }
          }
        ]
          .map((e) => JSON.stringify(e))
          .join('\n') + '\n'
      );
      const observed = await fetch(url + '/api/native-context?thread_id=' + thread).then((r) => r.json());
      assert.equal(observed.available, true);
      const snapshot = await fetch(url + '/api/snapshot').then((r) => r.json());
      const captured = snapshot.events.filter((e) => e.type === 'model.request');
      assert.deepEqual(
        captured.map((e) => e.payload.request_body),
        requests
      );
      assert.equal(requests.length, i);
      assert.equal(snapshot.events.at(-1).type, 'native.context');
      await page.waitForFunction(
        (n) => document.querySelector('#contextWindowValue').textContent.includes(String(n)),
        321 + i
      );
      await settle();
      const followed = await active.evaluateAll((rows) => rows.map((row) => row.dataset.contextRequest));
      previousId = captured.at(-1).id;
      assert.deepEqual(await page.locator('.cx-call').evaluateAll(rows => rows.map(row => row.dataset.contextRequest)),
        captured.map(event => event.id));
      assert.equal(await page.locator('.cx-handoff').isVisible(), false);
      if (process.env.UI_SCREENSHOT_DIR) {
        const name = i === 1 ? 'trace-after-usage.png' : 'trace-next-query.png';
        await page.screenshot({ path: path.join(process.env.UI_SCREENSHOT_DIR, name) });
      }
      await page.locator('[data-view-tab="timeline"]').click();
      await page.locator('#traceSearch').fill('model.request');
      await page
        .locator('.event-item')
        .filter({ has: page.locator('.event-type', { hasText: 'model.request' }) })
        .last()
        .click();
      await check(captured.at(-1).id, requests.at(-1));
      assert.equal(await page.locator('#followEvents').isChecked(), false);
      t.diagnostic('Raw events -> model.request restored the exact wire JSON for turn ' + i);
      assert.deepEqual(followed, [captured.at(-1).id], 'automatic selection was lost after native.context');
      await page.locator('#followEvents').check();
      await page.locator('[data-view-tab="timeline"]').click();
      await page.locator('[data-view-tab="request"]').click();
      await check(captured.at(-1).id, requests.at(-1));
      await page.reload();
      await page.locator('.role-assistant').first().waitFor();
      await trace.click();
      await check(captured.at(-1).id, requests.at(-1));
      await page.locator('#traceSessionScope').selectOption('all');
      await check(captured.at(-1).id, requests.at(-1));
      await page.locator('#traceSessionScope').selectOption('conversation');
      await workspace.click();
    }
    assert.deepEqual(errors, []);
  }
);
