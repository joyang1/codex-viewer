import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { buildStartCommand, deriveModelTraceEvents } from '../src/live-server.js';
import { DirectBackendProxy } from '../src/live/direct-proxy.js';

const cli = process.env.CONTEXT_NATIVE_CLI;
test('real native image CLI: generated commands preserve prompt and resume ID across variadic images', { skip: !cli, timeout: 120000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-native-image-'));
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'project');
  await fs.mkdir(home); await fs.mkdir(workspace);
  const file = path.join(workspace, "image with spaces'quote.png");
  const png = await fs.readFile(new URL('../public/assets/codex-light.png', import.meta.url));
  await fs.writeFile(file, png);
  const requests = [];
  const captured = [];
  const children = new Set();
  let seq = 0;
  let fixtureError;
  const upstream = http.createServer(async (req, res) => {
    try {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      if (!req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
      const body = JSON.parse(Buffer.concat(chunks));
      requests.push(body);
      const id = requests.length;
      const item = { id: `msg_image_${id}`, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: `Image fixture reply ${id}.`, annotations: [] }] };
      const response = { id: `resp_image_${id}`, status: 'completed', model: body.model, output: [item], usage: { input_tokens: 100, output_tokens: 5, total_tokens: 105 } };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const value of [{ type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
        { type: 'response.output_item.added', output_index: 0, item }, { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response }]) res.write(`data: ${JSON.stringify(value)}\n\n`);
      res.end();
    } catch (error) { fixtureError = error; res.writeHead(500); res.end('fixture error'); }
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  const proxy = new DirectBackendProxy({ port: 0, openAiOrigin: origin, chatgptOrigin: origin, getRunId: () => 1,
    onEvent: event => captured.push(...deriveModelTraceEvents(event, { runId: 1, nextSeq: () => ++seq })) });
  await proxy.start();
  t.after(async () => {
    for (const child of children) child.kill('SIGTERM');
    await proxy.stop(); upstream.closeAllConnections(); await new Promise(resolve => upstream.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.writeFile(path.join(home, 'config.toml'), `model_provider="fixture"\nmodel="gpt-5.4"\napproval_policy="never"\nsandbox_mode="read-only"\n[features]\nplugins=false\n[model_providers.fixture]\nname="local image fixture"\nbase_url="${proxy.baseUrl()}/v1"\nwire_api="responses"\nrequires_openai_auth=false\nrequest_max_retries=0\nstream_max_retries=0\n`);
  async function execute(message) {
    const command = buildStartCommand(message, cli);
    const child = spawn('/bin/zsh', ['-lc', command], { cwd: workspace, env: { ...process.env, CODEX_HOME: home,
      OPENAI_API_KEY: 'local-fixture-not-a-secret', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    let stdout = ''; let stderr = '';
    child.stdout.on('data', value => { stdout += value; }); child.stderr.on('data', value => { stderr += value; });
    const timeout = setTimeout(() => child.kill('SIGTERM'), 30000);
    const [code] = await once(child, 'close'); clearTimeout(timeout); children.delete(child);
    assert.equal(fixtureError, undefined);
    assert.equal(code, 0, `${stderr}\n${stdout}`);
    assert.match(stdout, /Image fixture reply/);
    return stdout.trim().split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  }
  const image = { id: 'image', kind: 'image', name: 'image.png', path: file, mime_type: 'image/png' };
  const first = await execute({ task: '描述这张图片', attachments: [image] });
  const thread = first.find(event => event.type === 'thread.started')?.thread_id;
  assert.ok(thread);
  const second = await execute({ task: '--describe both images', thread_id: thread, attachments: [image, { ...image, id: 'second' }] });
  assert.equal(second.find(event => event.type === 'thread.started')?.thread_id, thread);
  await execute({ attachments: [image] });
  assert.equal(requests.length, 3);
  for (const [index, body] of requests.entries()) {
    const user = body.input.findLast(item => item.role === 'user');
    const images = user.content.filter(item => item.type === 'input_image');
    assert.equal(images.length, index === 1 ? 2 : 1, JSON.stringify({ index, content: user.content.map(item => ({ type: item.type, text: item.text?.slice(0, 300) })) }));
    assert.ok(images.every(item => item.image_url.startsWith('data:image/')));
  }
  assert.ok(requests[0].input.findLast(item => item.role === 'user').content.some(item => item.text === '描述这张图片'));
  assert.ok(requests[1].input.findLast(item => item.role === 'user').content.some(item => item.text === '--describe both images'));
  assert.deepEqual(captured.filter(event => event.type === 'model.request').map(event => event.payload.request_body), requests);
  t.diagnostic('Native CLI verified: image + Chinese prompt, two-image resume, image-only; responses crossed the proxy.');
});
