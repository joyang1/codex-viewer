import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { startServer } from '../src/live-server.js';
import { DirectBackendProxy } from '../src/live/direct-proxy.js';

const cli = process.env.CONTEXT_NATIVE_CLI;
const browserModule = process.env.I18N_PLAYWRIGHT_PATH;
const quote = value => `'${String(value).replaceAll("'", "'\\''")}'`;

for (const direct of [false, true]) test('image end-to-end: browser upload, real server and native CLI, proxy capture, reply and resume (' +
  (direct ? 'named provider' : 'existing proxy') + ')', {
  skip: !cli || !browserModule, timeout: 120000
}, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-image-ui-'));
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'project');
  await fs.mkdir(home); await fs.mkdir(workspace);
  const requests = [];
  let fixtureError;
  const upstream = http.createServer(async (req, res) => {
    try {
      if (!req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      requests.push(body);
      const id = requests.length;
      const item = { id: `msg_ui_${id}`, type: 'message', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', text: `Local image fixture reply ${id}.`, annotations: [] }] };
      const response = { id: `resp_ui_${id}`, status: 'completed', model: body.model, output: [item],
        usage: { input_tokens: 100, output_tokens: 5, total_tokens: 105 } };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const event of [
        { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
        { type: 'response.output_item.added', output_index: 0, item },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response }
      ]) res.write(`data: ${JSON.stringify(event)}\n\n`);
      res.end();
    } catch (error) { fixtureError = error; res.writeHead(500); res.end('fixture error'); }
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  // Only the upstream is substituted. Browser, upload, socket, runner, CLI and
  // proxy execute their real implementations, without using account credentials.
  const startProxy = DirectBackendProxy.prototype.start;
  t.mock.method(DirectBackendProxy.prototype, 'start', async function () {
    this.openAiOrigin = origin; this.chatgptOrigin = origin;
    return startProxy.call(this);
  });
  const bin = path.join(root, 'codex');
  await fs.writeFile(bin, `#!/bin/sh\nexport CODEX_HOME=${quote(home)}\nexport OPENAI_API_KEY=local-fixture-not-a-secret\nexport HTTP_PROXY='' HTTPS_PROXY='' ALL_PROXY=''\nexport NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost\nexec ${quote(cli)} "$@"\n`, { mode: 0o700 });
  const configPath = path.join(home, 'config.toml');
  await fs.writeFile(configPath, 'model="gpt-5.4"\n');
  let app; let browser;
  t.after(async () => {
    await browser?.close();
    if (app) {
      app.stopRunner(); app.closeSockets(); await app.stopProxy();
      app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve));
    }
    upstream.closeAllConnections(); await new Promise(resolve => upstream.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  app = await startServer({ port: 0, options: { codexBin: bin, codexHome: home, configPath, workdir: workspace, attachmentDir: path.join(root, 'attachments') } });
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const initial = await fetch(`${url}/api/snapshot`).then(res => res.json());
  await fs.writeFile(configPath, `model_provider="fixture"\nmodel="gpt-5.4"\napproval_policy="never"\nsandbox_mode="read-only"\n[features]\nplugins=false\n[model_providers.fixture]\nname="local image fixture"\nbase_url="${direct ? origin : initial.proxy.base_url}/v1"\nwire_api="responses"\nrequires_openai_auth=false\nrequest_max_retries=0\nstream_max_retries=0\n`);
  const { chromium } = await import(pathToFileURL(browserModule).href);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1360, height: 960 }, colorScheme: 'light' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#workspaceGuard').dataset.state === 'ready');
  const png = await fs.readFile(new URL('../public/assets/codex-light.png', import.meta.url));
  await page.locator('#imageInput').setInputFiles({ name: "architecture 'diagram.png", mimeType: 'image/png', buffer: png });
  await page.locator('#attachmentList [data-status="ready"]').waitFor();
  const prompt = '\u63cf\u8ff0\u8fd9\u5f20\u56fe\u7247';
  await page.locator('#task').fill(prompt);
  await page.locator('#runTask').click();
  await page.waitForFunction(() => !document.querySelector('.conversation-turn.pending') &&
    document.querySelector('.role-assistant')?.textContent.includes('Local image fixture reply 1.'));
  const first = await fetch(`${url}/api/snapshot`).then(res => res.json());
  assert.equal(first.status.exitCode, 0);
  assert.equal(first.status.transport, 'app-server');
  assert.ok(first.status.pid > 0);
  assert.ok(first.events.find(event => event.type === 'session.request').payload.injected_base_urls['model_providers.fixture.base_url']);
  const attachment = first.events.find(event => event.type === 'session.request').payload.attachments[0];
  assert.deepEqual(await fs.readFile(attachment.path), png, 'Upload preserves image bytes');
  assert.equal(requests.length, 1);
  const sent = requests[0].input.findLast(item => item.role === 'user').content;
  assert.ok(sent.some(item => item.type === 'input_text' && item.text === prompt));
  assert.equal(sent.filter(item => item.type === 'input_image').length, 1);
  await page.locator('#task').fill('Describe it again');
  await page.locator('#runTask').click();
  await page.waitForFunction(() => !document.querySelector('.conversation-turn.pending') &&
    [...document.querySelectorAll('.role-assistant')].some(el => el.textContent.includes('Local image fixture reply 2.')));
  const second = await fetch(`${url}/api/snapshot`).then(res => res.json());
  assert.equal(second.native_session.thread_id, first.native_session.thread_id);
  assert.equal(second.status.pid, first.status.pid);
  assert.deepEqual(second.events.filter(e => e.type === 'thread.started').map(e => [e.payload.method, e.payload.reused]),
    [['thread/start', false], [null, true]]);
  assert.deepEqual(second.events.filter(e => e.type === 'native.context').map(e => [e.runId, e.payload.used_tokens]),
    [[1, 105], [2, 105]]);
  assert.deepEqual(second.events.filter(e => e.type === 'model.request').map(e => e.runId), [1, 2]);
  assert.equal(requests.length, 2);
  assert.ok(requests[1].input.some(item => item.content?.some(part => part.type === 'input_image')), 'Native resume retains the original image');
  assert.deepEqual(second.events.filter(event => event.type === 'model.request').map(event => event.payload.request_body), requests);
  await page.locator('.app-tab[data-app-tab="visualization"]').click();
  assert.equal(await page.locator('.cx-call').count(), 2, 'Both requests belong to the displayed conversation');
  await page.locator('.app-tab[data-app-tab="input"]').click();
  if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/native-image-e2e.png` });
  await page.reload();
  await page.locator('.role-assistant').first().waitFor();
  assert.equal(await page.locator('.role-assistant').count(), 2, 'Replies survive reload');
  assert.equal(await page.locator('.conversation-failure').count(), 0);
  assert.equal(fixtureError, undefined);
  assert.deepEqual(errors, []);
});
