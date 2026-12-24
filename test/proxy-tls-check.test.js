import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';
import { startServer } from '../src/live-server.js';
import { checkUpstreamTls } from '../src/live/proxy/tls-check.js';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return server.address().port;
}

async function setup(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viewer-tls-'));
  const configPath = path.join(root, 'config.toml');
  const ca = path.join(root, 'ca.pem');
  const saved = { ...process.env };
  const keys = ['CODEX_CA_CERTIFICATE', 'SSL_CERT_FILE', 'no_proxy', 'https_proxy', 'wss_proxy'];
  t.after(async () => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  for (const key of keys) delete process.env[key];
  process.env.no_proxy = 'localhost,127.0.0.1';
  const app = await startServer({ port: 0, options: { codexHome: root, workdir: root, ...options } });
  t.after(async () => {
    app.closeSockets();
    await app.stopProxy();
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
  });
  const url = 'http://127.0.0.1:' + app.server.address().port;
  const get = async name => (await fetch(url + '/api/' + name)).json();
  const endpoint = url + '/api/proxy/tls-check';
  const check = (headers = {}) => fetch(endpoint, {
    method: 'POST', headers: { 'X-Codex-Viewer': 'tls-check', ...headers }
  });
  return { root, ca, get, check, endpoint, configPath, url };
}

async function upstream(t, root) {
  const run = (...args) => execFileSync('openssl', args, { cwd: root, stdio: 'ignore' });
  const key = ['req', '-new', '-newkey', 'rsa:2048', '-nodes'];
  run(...key, '-x509', '-days', '1', '-subj', '/CN=Fixture root', '-keyout', 'ca.key', '-out', 'ca.pem');
  run(...key, '-subj', '/CN=fixture.invalid', '-keyout', 'leaf.key', '-out', 'leaf.csr');
  await fs.writeFile(path.join(root, 'extensions'), 'subjectAltName=DNS:fixture.invalid,IP:127.0.0.1\n');
  run('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial',
    '-days', '1', '-extfile', 'extensions', '-out', 'leaf.pem');
  const server = https.createServer({
    key: await fs.readFile(path.join(root, 'leaf.key')),
    cert: await fs.readFile(path.join(root, 'leaf.pem'))
  });
  let requests = 0;
  server.on('request', (_req, res) => { requests++; res.end('{}'); });
  return { port: await listen(t, server), requests: () => requests };
}

async function connectProxy(t, target, { requireAuthOnce = false } = {}) {
  const tunnel = http.createServer();
  const seen = [];
  tunnel.on('connect', (req, client) => {
    seen.push([req.url, req.headers]);
    if (requireAuthOnce && seen.length === 1) return client.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
    const dest = net.connect(target.port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      dest.pipe(client).pipe(dest);
    });
    client.on('error', () => dest.destroy());
    dest.on('error', () => client.destroy());
  });
  process.env.https_proxy = 'http://test:private@127.0.0.1:' + await listen(t, tunnel);
  return seen;
}

test('check is local, opt-in and independent from real requests; direct TLS verifies the configured CA', async t => {
  const { root, ca, get, check, endpoint, configPath } = await setup(t);
  const target = await upstream(t, root);
  await fs.writeFile(configPath, 'model_provider="fixture"\n[model_providers.fixture]\nbase_url="https://127.0.0.1:' +
    target.port + '/private-path/v1"');
  const before = await get('status');
  assert.equal(before.proxy.enabled, true);
  assert.equal(before.proxy.upstream_state, 'unknown');
  assert.equal((await fetch(endpoint, { method: 'POST' })).status, 403);
  assert.equal((await check({ origin: 'https://other.invalid' })).status, 403);
  const failed = await (await check()).json();
  assert.equal(failed.code, 'UNABLE_TO_VERIFY_LEAF_SIGNATURE');
  assert.equal(failed.stage, 'target');
  assert.equal(failed.certificate_error, true);
  assert.equal(failed.state, 'failed');
  if (tls.getCACertificates) {
    const saved = process.env.NODE_EXTRA_CA_CERTS;
    // Assigning this after startup must not make Node trust a new certificate.
    process.env.NODE_EXTRA_CA_CERTS = ca;
    try {
      const late = await (await check()).json();
      assert.equal(late.extra_ca_loaded, tls.getCACertificates('extra').length > 0);
      assert.equal(late.state, 'failed');
    } finally {
      if (saved === undefined) delete process.env.NODE_EXTRA_CA_CERTS;
      else process.env.NODE_EXTRA_CA_CERTS = saved;
    }
  }
  process.env.CODEX_CA_CERTIFICATE = path.join(root, 'private-ca-missing.pem');
  const missing = await (await check()).json();
  assert.equal(missing.code, 'INVALID_CA_BUNDLE');
  assert.equal(missing.stage, 'config');
  assert.doesNotMatch(JSON.stringify(missing), /private-ca-missing/);
  process.env.CODEX_CA_CERTIFICATE = ca;
  const trusted = await (await check()).json();
  assert.equal(trusted.state, 'ok');
  assert.equal(trusted.certificate.issuer, 'Fixture root');
  assert.ok(Date.parse(trusted.certificate.valid_to) > Date.parse(trusted.certificate.valid_from));
  assert.equal(trusted.via, 'direct');
  assert.doesNotMatch(JSON.stringify(trusted), /private-path|CERTIFICATE|\.pem/);
  assert.deepEqual(await get('status'), before);
  assert.equal(target.requests(), 0);
  const connection = await get('proxy/connection');
  assert.ok(connection.command);
  await fs.writeFile(configPath, 'openai_base_url="http://127.0.0.1:10001"');
  assert.deepEqual(await (await check()).json(), { state: 'skipped', code: 'NO_TLS' });
  await fs.writeFile(configPath, 'openai_base_url="https://secret@fixture.invalid"');
  assert.deepEqual(await (await check()).json(), { state: 'skipped', code: 'INVALID_ROUTE' });
});

test('CONNECT is anonymous, ignores user-supplied destinations, and reports proxy authentication separately', async t => {
  const { root, ca, endpoint, check } = await setup(t, { chatgptOrigin: 'https://fixture.invalid' });
  const target = await upstream(t, root);
  const seen = await connectProxy(t, target, { requireAuthOnce: true });
  const response = await fetch(endpoint + '?url=https://other.invalid', {
    method: 'POST', headers: { 'X-Codex-Viewer': 'tls-check', authorization: 'Bearer fixture',
      cookie: 'key=secret', 'content-type': 'application/json' }, body: '{"host":"other.invalid"}'
  });
  const refused = await response.json();
  assert.equal(refused.code, 'PROXY_HTTP_407');
  assert.equal(refused.stage, 'proxy');
  const untrusted = await (await check()).json();
  assert.equal(untrusted.code, 'UNABLE_TO_VERIFY_LEAF_SIGNATURE');
  assert.equal(untrusted.stage, 'target');
  process.env.CODEX_CA_CERTIFICATE = ca;
  const result = await (await check()).json();
  assert.equal(result.state, 'ok');
  assert.equal(result.via, 'proxy');
  assert.equal(result.host, 'fixture.invalid');
  assert.doesNotMatch(JSON.stringify(result), /private|secret|127\.0\.0\.1/);
  assert.equal(target.requests(), 0);
  assert.equal(seen.length, 3);
  for (const [name, headers] of seen) {
    assert.equal(name, 'fixture.invalid:443');
    assert.deepEqual(Object.keys(headers).sort(), ['host', 'proxy-connection']);
  }
});

test('a trusted CA cannot hide a hostname mismatch and a failed check cannot replace live evidence', async t => {
  const { root, ca, get, check } = await setup(t, { chatgptOrigin: 'https://wrong-name.invalid' });
  const target = await upstream(t, root);
  process.env.CODEX_CA_CERTIFICATE = ca;
  const seen = await connectProxy(t, target);
  const proxy = (await get('status')).proxy;
  const real = await fetch(proxy.base_url + '/responses');
  assert.equal(real.status, 400);
  const before = await get('status');
  assert.equal(before.proxy.upstream_state, 'error');
  const result = await (await check()).json();
  assert.equal(result.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
  assert.equal(result.certificate_error, true);
  assert.equal(result.state, 'failed');
  assert.equal(target.requests(), 0);
  assert.match(seen[0][1]['proxy-authorization'], /^Basic /);
  assert.equal(seen[1][1]['proxy-authorization'], undefined);
  assert.deepEqual(await get('status'), before);
});

test('only one check at a time; a stalled CONNECT times out and closes', { timeout: 5000 }, async t => {
  const { check } = await setup(t, { chatgptOrigin: 'https://fixture.invalid', upstreamTimeoutMs: 400 });
  const tunnel = http.createServer();
  process.env.https_proxy = 'http://127.0.0.1:' + await listen(t, tunnel);
  const connected = once(tunnel, 'connect');
  const pending = check();
  const [, client] = await connected;
  client.resume();
  const closed = once(client, 'end');
  assert.equal((await check()).status, 409);
  assert.equal((await (await pending).json()).code, 'ETIMEDOUT');
  await closed;
  client.destroy();
});

test('a previous WSS API request selects the WSS proxy, without forwarding websocket or auth headers', async t => {
  const { configPath } = await setup(t);
  const tunnel = http.createServer();
  const seen = [];
  tunnel.on('connect', (req, socket) => {
    seen.push(req.url);
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  process.env.wss_proxy = 'http://127.0.0.1:' + await listen(t, tunnel);
  process.env.https_proxy = 'http://127.0.0.1:1';
  const proxy = { openAiOrigin: 'https://api.invalid', chatgptOrigin: 'https://chat.invalid',
    upstreamTimeoutMs: 1500, baseUrl: () => 'http://127.0.0.1:1234' };
  const result = await checkUpstreamTls({ proxy, configPath, lastUrl: 'wss://api.invalid', signal: new AbortController().signal });
  assert.equal(result.code, 'PROXY_HTTP_403');
  assert.equal(result.transport, 'wss');
  assert.deepEqual(seen, ['api.invalid:443']);
});

const browserModule = process.env.I18N_PLAYWRIGHT_PATH;
test('browser: distinguish local availability, real upstream activity and anonymous TLS checks', {
  skip: !browserModule, timeout: 30000
}, async t => {
  const { root, ca, url, get, configPath, endpoint } = await setup(t, { codexBin: 'codex' });
  const target = await upstream(t, root);
  await fs.writeFile(configPath, 'openai_base_url="https://fixture.invalid/private-path"');
  const { chromium } = await import(pathToFileURL(browserModule).href);
  // On Linux Chrome can inherit https_proxy and send background CONNECTs
  // before navigation. Install the test proxy only in Viewer after launch.
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const connections = await connectProxy(t, target);
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 900 },
    colorScheme: 'light', deviceScaleFactor: 2, reducedMotion: 'reduce' });
  page.setDefaultTimeout(6000);
  const errors = [];
  const checks = [];
  page.on('request', request => {
    if (request.url() === endpoint) checks.push(request.method());
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('codex-viewer.locale', 'zh-CN'));
  await page.goto(url);
  const panel = page.locator('#proxyConnect');
  const button = page.locator('#checkProxyTls');
  const details = page.locator('#proxyTlsDetails');
  async function capture(name) {
    if (!process.env.UI_SCREENSHOT_DIR) return;
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    const { x, y, width, height } = await panel.locator('.proxy-check').boundingBox();
    await page.screenshot({ path: process.env.UI_SCREENSHOT_DIR + '/' + name + '.png',
      clip: { x: x - 18, y: y - 18, width: width + 36, height: height + 16 }, animations: 'disabled' });
  }
  await page.locator('#proxyConnect[data-status="local"]').waitFor({ state: 'attached' });
  await panel.locator('summary').click();
  assert.equal(await page.locator('#proxyLocalState').textContent(), '已启动');
  assert.equal(await page.locator('#proxyRequestState').textContent(), '暂无结果');
  assert.equal(await page.locator('#proxyTlsState').textContent(), '未检测');
  assert.deepEqual(checks, [], 'Opening the panel must not start a TLS check');
  assert.equal(connections.length, 0, 'Only a manual check may open a tunnel');
  const before = await get('status');
  const pending = page.waitForRequest('**/api/proxy/tls-check');
  await button.click();
  const check = await pending;
  assert.equal(check.postData(), null);
  assert.equal(check.headers().authorization, undefined);
  assert.equal(check.headers().cookie, undefined);
  await panel.locator('[data-state="failed"]').waitFor();
  assert.deepEqual(checks, ['POST']);
  assert.deepEqual(connections.map(([host]) => host), ['fixture.invalid:443']);
  assert.match(await details.innerText(), /UNABLE_TO_VERIFY_LEAF_SIGNATURE/);
  assert.match(await page.locator('#proxyTlsHint').innerText(), /NODE_EXTRA_CA_CERTS/);
  await capture('tls-zh-CN');
  await page.keyboard.press('Escape');
  await page.locator('#languageToggle').click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.body.dataset.inputTheme === 'dark');
  await page.setViewportSize({ width: 390, height: 760 });
  await panel.locator('summary').click();
  assert.equal(await button.innerText(), 'Check again');
  assert.match(await page.locator('#proxyTlsHint').innerText(), /private CA/);
  await capture('tls-en');
  process.env.CODEX_CA_CERTIFICATE = ca;
  await button.click();
  await page.locator('#proxyTlsState[data-state="ok"]').waitFor();
  assert.equal(await page.locator('#proxyTlsState').innerText(), 'Verified');
  assert.equal(await page.locator('#proxyRequestState').innerText(), 'No result yet');
  assert.match(await details.innerText(), /Issuer: Fixture root/);
  assert.doesNotMatch(await details.innerText(), /private-path|UNABLE_TO_VERIFY/);
  assert.ok(await panel.locator('.proxy-panel').evaluate(el => el.scrollWidth <= el.clientWidth &&
    el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().bottom <= innerHeight));
  if (process.env.UI_SCREENSHOT_DIR) await panel.locator('.proxy-panel').screenshot({ path: process.env.UI_SCREENSHOT_DIR + '/tls-success.png' });
  const after = await get('status');
  assert.equal(after.runId, before.runId);
  assert.deepEqual(after.stats, before.stats);
  assert.equal(after.app_server.running, false);
  assert.deepEqual(checks, ['POST', 'POST']);
  assert.deepEqual(connections.map(([host]) => host), ['fixture.invalid:443', 'fixture.invalid:443']);
  assert.equal(target.requests(), 0);
  assert.deepEqual(errors, []);
});
