import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { inspectRequestContext } from '../public/context-inspector.js';
import { contextSelectionId, conversationTraceEvents, previousTurnContext, sameRunPreview, missingCaptureReason } from '../public/conversation-trace.js';
import { parseCodexConfigDefaults } from '../src/live-server.js';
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

test('explicit default ChatGPT endpoint is still captured, custom endpoints remain untouched', () => {
  for (const base of ['https://chatgpt.com/backend-api/codex', 'https://chatgpt.com/backend-api/codex/']) {
    assert.ok(!parseCodexConfigDefaults('openai_base_url = "' + base + '"').custom_inference);
  }
  for (const base of ['http://localhost:1234/v1', 'https://chatgpt.com/backend-api/codex/custom', 'https://other.example']) {
    assert.ok(parseCodexConfigDefaults("openai_base_url = '" + base + "'").custom_inference);
  }
});

test('capture diagnostics distinguish no traffic, bypass, unknown format and decoding errors', () => {
  assert.equal(missingCaptureReason([], undefined), 'missing');
  const start = { type: 'session.request', runId: 1, payload: { mode: 'native-new', injected_base_urls: null } };
  const done = { type: 'turn.completed', runId: 1 };
  const raw = { type: 'network.request', runId: 1 };
  assert.equal(missingCaptureReason([start, done], done), 'bypass');
  assert.equal(missingCaptureReason([{ ...start, payload: {} }, done], done), 'noTraffic');
  assert.equal(missingCaptureReason([start, raw, done], done), 'unrecognized');
  assert.equal(missingCaptureReason([start, { ...raw, body_decode_error: 'zstd' }, done], done), 'decode');
  assert.equal(missingCaptureReason([start, { ...raw, body_json_truncated: true }, done], done), 'truncated');
});

test('a navigation preview respects submission, thread, bad input and warmup boundaries', () => {
  const start = { id: 'start', type: 'session.request', runId: 1, payload: { thread_id: thread } };
  const warm = { ...request, id: 'warm', payload: { request_body: { generate: false } } };
  assert.equal(sameRunPreview([start, warm, request], start.id), request);
  assert.equal(inspectRequestContext([start, request], start.id), null);
  assert.equal(sameRunPreview([start, warm], start.id), null);
  assert.equal(sameRunPreview([start, { ...start, id: 'later' }, request], start.id), null);
  assert.equal(sameRunPreview([start, { ...request, thread_id: 'other' }], start.id), null);
  assert.equal(sameRunPreview([start, request].map(e => ({ ...e, runId: 0 })), start.id), null);
  const bad = { id: 'bad', type: 'network.request', runId: 1, body_decode_error: 'invalid' };
  assert.equal(sameRunPreview([start, bad, request], start.id), null);
  assert.equal(sameRunPreview([start, request, bad, usage], usage.id), null);
});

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
for (const configured of [false, true]) test(
  'workspace: inspect compressed HTTP and binary WebSocket capture after delayed usage, reload and resume (' +
    (configured ? 'configured endpoint' : 'default endpoint') + ')',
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
    const reply = [
      '## 阅读结果', '', '> **摘要**：已完成核对。', '',
      '| 指标 | 结果 |', '| --- | --- |', '| 状态 | 通过 |', '',
      '1. 检查输入', '   - 读取 `input`', '',
      '```js', 'const ok = true;', '```', '',
      '<img src=x onerror=alert(1)> ![external](https://example.invalid/a.png)'
    ].join('\n');
    const requests = [];
    const routes = [];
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
      routes.push([req.url, req.headers['content-encoding']]);
      const decoder = req.headers['content-encoding'] === 'zstd' ? zlib.zstdDecompressSync : zlib.gunzipSync;
      requests.push(JSON.parse(decoder(Buffer.concat(chunks)).toString()));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'resp_' + requests.length, status: 'completed', output: [
        { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'checking' }] },
        { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: reply }] }
      ] }));
    });
    const sockets = new WebSocketServer({ server: upstream });
    sockets.on('connection', (ws, req) => ws.on('message', (data, binary) => {
      routes.push([req.url, binary ? 'binary' : 'text']);
      requests.push(JSON.parse(data.toString()));
      ws.send(JSON.stringify({ type: 'response.completed', response: { id: 'resp_2', status: 'completed', output: [] } }));
    }));
    let browser, service;
    t.after(async () => {
      releaseResume();
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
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
    if (configured) await fs.writeFile(configPath, 'model="fixture"\nopenai_base_url="' + origin + '/gateway/v1/"\n');
    // No proxy address in the fixture. The viewer has to inject its own command-line option.
    await fs.writeFile(
      bin,
      [
        '#!/usr/bin/env node',
        'const emit = e => console.log(JSON.stringify(e));',
        'const thread_id = ' + JSON.stringify(thread) + ';',
        'let count=0, decide;',
        'const base=JSON.parse(process.argv.find(x=>x.startsWith("openai_base_url=")).split("=")[1]);',
        'if(new URL(base).hostname!=="127.0.0.1") throw Error("Fixture only uses loopback");',
        'require("node:readline").createInterface({input:process.stdin}).on("line",s=>{',
        'const {method,id,params,result}=JSON.parse(s);',
        'if(id==="check")return decide(result.decision);',
        'if(method==="initialize")return emit({id,result:{}});',
        'if(method==="thread/start")return emit({id,result:{thread:{id:thread_id}}});',
        'if(method!=="turn/start")return;',
        'const turnId="turn-"+(++count);',
        'emit({id,result:{turn:{id:turnId,status:"inProgress"}}});',
        'const event=(method,data)=>emit({method,params:{threadId:thread_id,turnId,...data}});',
        'const body={model:"fixture",instructions:"Use the supplied source.",tools:[{type:"function",name:"read_file"},{type:"function",name:"mcp__docs__search"}],input:[',
        ' {role:"developer",content:"<skills_instructions>\\n- pdf: Inspect documents\\n</skills_instructions>"},',
        ' {role:"user",content:params.input[0].text}]};',
        'async function send() {',
        ' if (count===1) {',
        '   const decision = new Promise(resolve => {decide=resolve;});',
        '   emit({id:"check",method:"item/commandExecution/requestApproval",params:{threadId:thread_id,turnId,itemId:"test-cmd",command:"pwd"}});',
        '   if(await decision!=="accept")throw Error("unexpected decision");',
        '   const z=require("node:zlib");',
        '   const encoding=z.zstdCompressSync ? "zstd" : "gzip";',
        '   const bytes=(z.zstdCompressSync||z.gzipSync)(JSON.stringify(body));',
        '   const r=await fetch(base+"/responses",{method:"POST",headers:{"Content-Type":"application/json","Content-Encoding":encoding},body:bytes});',
        '   return r.json();',
        ' }',
        ' event("item/agentMessage/delta",{itemId:"progress",delta:"Checking the second section"});',
        ' await fetch("' + origin + '/wait-for-inspector");',
        ' const WebSocket=require(' + JSON.stringify(createRequire(import.meta.url).resolve('ws')) + ');',
        ' return new Promise((resolve,reject)=>{',
        '   const ws=new WebSocket(base.replace("http:", "ws:")+"/responses");',
        '   ws.on("error",reject);',
        '   ws.once("open",()=>ws.send(Buffer.from(JSON.stringify({type:"response.create",...body}))));',
        '   ws.once("message",()=>{ws.close(); resolve()});',
        ' });',
        '}',
        'send().then(()=>{',
        ' event("item/completed",{item:{type:"commandExecution",id:"test-cmd",command:"pwd",status:"completed",exitCode:0}});',
        ' event("item/completed",{item:{type:"agentMessage",text:' + JSON.stringify(reply) + '}});',
        ' event("turn/completed",{turn:{id:turnId,status:"completed"}});',
        '});',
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
      '/vendor/markdown-it.mjs',
      '/vendor/tokenizer/encoding/o200k_base.js',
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
    const version = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url))).version;
    assert.equal(await page.locator('#viewerVersion').innerText(), 'v' + version);
    const checkUsage = async () => {
      await page.locator('#contextWindow > summary').click();
      await page.waitForFunction(() => document.querySelectorAll('.context-usage-tokens[data-count]').length === 5);
      const tokens = await page.locator('.context-usage-tokens').evaluateAll(items => items.map(item => Number(item.dataset.count)));
      assert.ok(tokens.every(n => n > 0), JSON.stringify(tokens));
      if (process.env.UI_SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.UI_SCREENSHOT_DIR, 'workspace-usage.png') });
      }
      await page.keyboard.press('Escape');
      return tokens;
    };
    let previousId;
    let previousUsage;
    for (let i = 1; i <= 2; i++) {
      await page.locator('#task').fill('请阅读 **第 ' + i + ' 节**' + (i === 2 ? '，并列出其中的重要结论。' : ''));
      await page.locator('#runTask').click();
      if (i === 1) {
        const prompt = page.locator('#turnApproval[open]');
        assert.equal(await prompt.locator('pre').innerText(), 'pwd');
        assert.equal(await prompt.locator('h2').innerText(), '允许执行这条命令？');
        await prompt.locator('button[value="accept"]').click();
        await prompt.waitFor({ state: 'hidden' });
      }
      if (i === 2) {
        await page.waitForFunction(() => document.querySelector('.pending [data-tool-activity-run="2"]'));
        assert.deepEqual(await checkUsage(), previousUsage);
        await trace.click();
        await check(previousId, requests[0]);
        assert.equal(requests.length, 1);
        assert.match(await page.locator('.cx-handoff').innerText(), /第 1 轮/);
        if (process.env.UI_SCREENSHOT_DIR) {
          await page.screenshot({ path: path.join(process.env.UI_SCREENSHOT_DIR, 'trace-during-query.png') });
        }
        await page.reload();
        await page.waitForFunction(() => document.querySelector('.pending [data-tool-activity-run="2"]'));
        await page.waitForFunction(() => document.querySelector('.pending .role-assistant')?.textContent.includes('Checking the second section'));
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
          { type: 'turn_context', payload: { turn_id: 'turn-' + i } },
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
      assert.deepEqual(routes.at(-1), [configured ? '/gateway/v1/responses' : '/backend-api/codex/responses', i === 2 ? 'binary' : zlib.zstdCompressSync ? 'zstd' : 'gzip']);
      const start = snapshot.events.findLast(e => e.type === 'session.request');
      assert.ok(start.payload.injected_base_urls.openai_base_url.startsWith('http://127.0.0.1:'));
      assert.equal(start.payload.capture_route, configured ? 'configured' : 'default');
      const inspected = inspectRequestContext(snapshot.events, captured.at(-1).id);
      assert.equal(inspected.reply, reply);
      assert.equal(inspected.replySource, i === 1 ? 'model' : 'cli');
      const replyRow = page.locator('.cx-sequence > li:last-child .cx-reply');
      assert.equal(await replyRow.count(), 1);
      assert.equal((await replyRow.locator('summary').innerText()).includes('CLI'), i === 2);
      assert.equal(await page.locator('.cx-reply h2').textContent(), '阅读结果');
      assert.equal(await page.locator('.cx-reply blockquote strong').textContent(), '摘要');
      assert.equal(await page.locator('.cx-reply img').count(), 0);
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
      await page.locator('#traceSearch').fill('session.request');
      await page.locator('.event-item').filter({ has: page.locator('.event-type', { hasText: 'session.request' }) }).last().click();
      await check(captured.at(-1).id, requests.at(-1));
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
      const answer = page.locator('.role-assistant .conversation-bubble-text').last();
      for (const selector of ['blockquote strong', 'table tbody td', 'ol ul code', 'pre code.language-js']) {
        assert.ok(await answer.locator(selector).count(), selector);
      }
      assert.equal(await answer.locator('img').count(), 0);
      assert.equal(await page.locator('.role-user strong').last().textContent(), '第 ' + i + ' 节');
      const currentUsage = await checkUsage();
      if (i === 2) assert.ok(currentUsage[2] > previousUsage[2]);
      previousUsage = currentUsage;
      t.diagnostic('Five local token counts in turn ' + i + ': ' + previousUsage.join(', '));
    }
    const firstTool = page.locator('[data-open-tool-trace="1"]');
    await firstTool.evaluate(button => { button.closest('details').open = true; });
    await firstTool.click();
    await page.locator('.cx-harness-evidence').waitFor({ timeout: 4000 });
    assert.equal(await page.locator('#followEvents').isChecked(), false);
    assert.equal(await page.locator('#traceSessionScope').inputValue(), 'conversation');
    assert.equal(await active.getAttribute('data-context-request'),
      await page.locator('.cx-call').first().getAttribute('data-context-request'));
    assert.deepEqual(errors, []);
  }
);

test('workspace without wire capture: tool link, native inputs, token estimates, answer and reload', {
  skip: !playwright, timeout: 40000
}, async t => {
  const { chromium } = await import(pathToFileURL(playwright).href);
  const { startServer } = await import(process.env.CONTEXT_VIEWER_ENTRY
    ? pathToFileURL(process.env.CONTEXT_VIEWER_ENTRY).href : '../src/live-server.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-missing-'));
  const bin = path.join(root, 'codex');
  const sessions = path.join(root, 'sessions');
  const configPath = path.join(root, 'config.toml');
  const answer = 'result <img src=x onerror=alert(1)>';
  const task = 'Check the working directory';
  await fs.mkdir(sessions);
  await fs.writeFile(configPath, 'model="fixture"\n');
  const cli = [
    { type: 'thread.started', thread_id: thread },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'command_execution', id: 'cmd', command: 'pwd', status: 'completed', aggregated_output: 'local output' } },
    { type: 'item.completed', item: { type: 'agent_message', text: answer } },
    { type: 'turn.completed', usage: { input_tokens: 140, output_tokens: 10 } }
  ];
  await fs.writeFile(bin, '#!/usr/bin/env node\nfor(const event of ' + JSON.stringify(cli) +
    ') console.log(JSON.stringify(event));\n', { mode: 0o700 });
  const service = await startServer({ port: 0, options: { runner: 'exec', proxy: false, codexHome: root, configPath, codexBin: bin, workdir: root } });
  const url = 'http://127.0.0.1:' + service.server.address().port;
  let browser;
  t.after(async () => {
    await browser?.close();
    service.stopRunner(); service.closeSockets(); await service.stopProxy();
    service.server.closeAllConnections();
    await new Promise(resolve => service.server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1360, height: 920 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#workspaceGuard').dataset.state === 'ready');
  await page.locator('#task').fill(task);
  await page.locator('#runTask').click();
  await page.locator('.role-assistant:not(.role-pending)').waitFor();
  const { events } = await fetch(url + '/api/snapshot').then(r => r.json());
  assert.equal(events.some(e => e.type === 'model.request'), false);
  const { submission_id, injected_base_urls, cwd } = events.find(e => e.type === 'session.request').payload;
  assert.equal(injected_base_urls, null);
  const openTrace = async () => {
    const button = page.locator('[data-open-tool-trace="1"]');
    await button.evaluate(el => { el.closest('details').open = true; });
    await button.click();
    await page.locator('.cv-local-trace').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('.cv-local-trace .cx-document pre').textContent(), task);
    assert.equal(await page.locator('.cv-local-trace .conversation-bubble-text p').textContent(), answer);
    assert.equal(await page.locator('.cv-local-trace img, [data-context-json="copy"]').count(), 0);
    assert.match(await page.locator('.cv-local-trace .conversation-tools').textContent(), /local output/);
  };
  await openTrace();
  await page.locator('.cv-local-trace .cx-scope-note').waitFor({ timeout: 4000 });
  assert.equal(await page.locator('.cv-local-layer').count(), 0);
  const timestamp = events.find(e => e.type === 'turn.started').timestamp;
  const items = [
    { type: 'message', role: 'developer', content: 'System rules' },
    { type: 'message', role: 'developer', content: '<skills_instructions>\n- pdf: Inspect documents\n</skills_instructions>' },
    { type: 'additional_tools', tools: [{ type: 'function', name: 'pwd' }, { type: 'function', name: 'mcp__docs__read' }] },
    { type: 'message', role: 'user', content: task },
    { type: 'function_call', call_id: 'cmd', name: 'pwd', arguments: '{}' },
    { type: 'function_call_output', call_id: 'cmd', output: 'local output' }
  ];
  const rows = [
    { type: 'session_meta', payload: { id: thread, source: 'exec', creator_account_id: 'private-metadata' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 't' } },
    { type: 'turn_context', payload: { turn_id: 't', cwd } },
    ...items.map(payload => ({ type: 'response_item', payload })),
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: answer } },
    { type: 'event_msg', payload: { type: 'task_complete', turn_id: 't', last_agent_message: answer } }
  ];
  await fs.writeFile(path.join(sessions, 'rollout-' + thread + '.jsonl'),
    rows.map(row => JSON.stringify({ ...row, timestamp })).join('\n') + '\n');
  const endpoint = url + '/api/native-trace?run_id=1&submission_id=' + submission_id;
  const headers = { 'X-Codex-Viewer': 'native-trace' };
  assert.equal((await fetch(endpoint)).status, 403);
  assert.equal((await fetch(endpoint + 'wrong', { headers })).status, 404);
  assert.deepEqual(await fetch(endpoint, { headers }).then(r => r.json()), { source: 'codex-rollout', items, answer });
  await page.reload();
  await page.locator('.role-assistant').waitFor();
  await page.locator('#contextWindow > summary').click();
  await page.waitForFunction(() => document.querySelectorAll('.context-usage-tokens[data-count]').length === 5, null, { timeout: 5000 });
  assert.match(await page.locator('#contextUsagePartial').textContent(), /本地会话记录|local session/i);
  assert.ok(await page.locator('.context-usage-tokens').evaluateAll(rows => rows.every(row => Number(row.dataset.count) > 0)));
  await page.keyboard.press('Escape');
  await openTrace();
  await page.locator('.cv-local-layer').first().waitFor({ timeout: 4000 });
  assert.equal(await page.locator('.cv-local-layer').count(), 4);
  if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.UI_SCREENSHOT_DIR, 'local-record.png') });
  assert.deepEqual(errors, []);
});
