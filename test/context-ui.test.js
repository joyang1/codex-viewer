import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';
import { projectEvent } from '../src/live/event-delivery.js';

const browserModule = process.env.I18N_PLAYWRIGHT_PATH;
const cwd = '/tmp/context-ui-fixture';
const text = 'Reading **PDF page 15** with `pdftotext`.\n\n- Captured text\n  - **Details**\n\n```js\nconst page = 15;\n```\n\n[Source](https://example.com)\n\n> Note\n\n| Page |\n| --- |\n| 15 |\n\n[bad](javascript:alert(1))';
const metadata = { thread_id: 'fixture-thread', turn_id: 'fixture-turn' };
const req = (id, input, extra = {}) => ({ id, runId: 42, type: 'model.request', category: 'request', payload: {
  source_event_id: `wire-${id}`, transport_request_id: 'fixture-socket',
  request_body: { model: 'fixture-model', client_metadata: metadata, input, ...extra }
} });
const done = (id, output) => ({ id: `done-${id}`, runId: 42, type: 'model.response.completed', category: 'response', payload: {
  transport_request_id: 'fixture-socket', response_id: id, status: 'completed', response: { id, output }
} });
function fixture() {
  const events = [req('warm', [], { generate: false }), done('r0', [])];
  for (let i = 1; i <= 5; i++) {
    const input = i === 1 ? [{ role: 'user', content: 'Read page 15' }]
      : [{ type: 'custom_tool_call_output', call_id: `call-${i - 1}`, output: `result-${i - 1}` }];
    const request = req(`q${i}`, input, { previous_response_id: `r${i - 1}` });
    const output = i === 5 ? [{ role: 'assistant', content: 'Final answer' }]
      : [{ type: 'custom_tool_call', call_id: `call-${i}`, name: 'read_pdf', input: `page ${i}` }];
    events.push({ id: `wire-q${i}`, runId: 42, request_id: 'fixture-socket', type: 'network.ws.frame', body_json: request.payload.request_body }, request,
      ...output.map((value, n) => ({ id: `item-${i}-${n}`, runId: 42, type: 'model.response.item', payload: { transport_request_id: 'fixture-socket', item: value } })), done(`r${i}`, output));
  }
  return events;
}

// Uses the actual app and CSS in an isolated browser, never a real Codex run.
test('context browser: streaming contrast, native request navigation and live follow', { skip: !browserModule }, async (suite) => {
  const { chromium } = await import(pathToFileURL(browserModule).href);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ colorScheme: 'light', reducedMotion: 'reduce', viewport: { width: 1360, height: 960 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://context.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/api/')) {
      const body = path === '/api/workspace/check' ? { workspace: { cwd, ok: true } }
        : path === '/api/workspace/tree' ? { cwd, entries: [] }
          : path === '/api/proxy/connection' ? { command: 'fixture-proxy-command' }
          : { status: { state: 'idle', cwd }, events: [], available: true, models: [
            { value: 'fixture-model', label: 'Fixture', context_window: 300000 },
            { value: 'other-model', label: 'Other model', context_window: 500000, effective_context_window_percent: 95 }
          ], defaults: { model: 'fixture-model' } };
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    }
    const file = path.startsWith('/vendor/xterm-addon-fit/') ? `../node_modules/@xterm/addon-fit/${path.slice('/vendor/xterm-addon-fit/'.length)}`
      : path.startsWith('/vendor/xterm/') ? `../node_modules/@xterm/xterm/${path.slice('/vendor/xterm/'.length)}`
      : path === '/vendor/markdown-it.mjs' ? '../node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs'
      : path.startsWith('/vendor/tokenizer/') ? '../node_modules/gpt-tokenizer/esm/' + path.slice('/vendor/tokenizer/'.length)
        : `../public${path === '/' ? '/index.html' : path}`;
    try {
      return await route.fulfill({ body: await readFile(new URL(file, import.meta.url)), contentType: /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/html' });
    } catch { return route.abort(); }
  });
  await page.addInitScript(({ cwd }) => {
    localStorage.setItem('codex-viewer:workdir:v1', cwd);
    localStorage.setItem('codex-viewer.locale', 'zh-CN');
    window.sent = [];
    class MockSocket extends EventTarget {
      static OPEN = 1; static CONNECTING = 0; static CLOSING = 2; static CLOSED = 3; readyState = 0;
      constructor() {
        super(); window.testSocket = this;
        setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); this.deliver({ type: 'snapshot', status: { state: 'idle', cwd }, events: [] }); }, 0);
      }
      deliver(message) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) })); }
      send(raw) {
        const message = JSON.parse(raw); window.sent.push(message);
        if (message.type === 'ping') this.deliver({ type: 'pong' });
        if (message.type === 'start') setTimeout(() => this.deliver({ type: 'started', runId: window.nextRun || 42, status: { state: 'running', cwd }, events: window.resumeEvents || [] }), 0);
      }
      close() { this.readyState = 3; }
    }
    window.WebSocket = MockSocket;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => {
      if (window.clipboardFault) throw new Error('Clipboard denied');
      window.copied = value;
    } } });
    const exec = document.execCommand.bind(document);
    document.execCommand = (...args) => window.clipboardFault ? false : exec(...args);
  }, { cwd });
  let captured = [];
  const deliver = (message) => {
    if (message.events) captured = message.events.slice();
    if (message.type === 'codex.event') captured.push(message.event);
    return page.evaluate((message) => window.testSocket.deliver(message), message);
  };
  const emit = (event) => deliver({ type: 'codex.event', event });
  const copy = async () => {
    await page.locator('[data-context-json="copy"]').click();
    return page.evaluate(() => JSON.parse(window.copied));
  };
  const contrast = async (selector) => page.evaluate((selector) => {
    // Query and measure in one browser task, so a pending-turn rerender cannot
    // detach a Playwright element handle between lookup and measurement.
    const element = document.querySelector(selector);
    // CSS color-mix computes to color(srgb ...), not necessarily rgb(0..255).
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const color = (value) => {
      if (!value) throw new Error('Element detached before contrast measurement');
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const luminance = (rgb) => rgb.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const fg = getComputedStyle(element).color;
    let parent = element;
    while (parent && ['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(parent).backgroundColor)) parent = parent.parentElement;
    const bg = getComputedStyle(parent || document.body).backgroundColor;
    const values = [luminance(color(fg)), luminance(color(bg))].sort((a, b) => b - a);
    return { fg, bg, ratio: (values[0] + 0.05) / (values[1] + 0.05), opacity: getComputedStyle(element.closest('.conversation-turn') || element).opacity };
  }, selector);
  try {
    await page.goto('http://context.test/');
    await page.waitForFunction(() => document.querySelector('#workspaceGuard').dataset.state === 'ready');
    await suite.test('workspace tabs: text and icons stay legible on hover, press and keyboard focus', async () => {
      for (const scheme of ['dark', 'light']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForFunction(value => document.body.dataset.inputTheme === value, scheme);
        for (const tab of ['visualization', 'input']) {
          const selector = `.app-tab[data-app-tab="${tab}"]`;
          const button = page.locator(selector);
          const check = async state => {
            for (const child of ['span', 'svg']) {
              const result = await contrast(selector + ' ' + child);
              assert.ok(result.ratio >= 4.5, `${scheme} ${tab} ${state} ${child}: ${JSON.stringify(result)}`);
            }
          };
          await page.mouse.move(0, 0);
          await page.locator('.app-tab.active').focus();
          await page.keyboard.press(tab === 'visualization' ? 'Tab' : 'Shift+Tab');
          assert.equal(await button.evaluate(el => el.matches(':focus-visible')), true);
          await check('focus');
          await page.locator('.app-tab.active').focus();
          await button.hover();
          await check('hover');
          await page.mouse.down();
          await check('pressed');
          await page.mouse.up();
          assert.equal(await button.getAttribute('aria-pressed'), 'true');
          await check('selected');
        }
      }
      await page.mouse.move(0, 0);
    });
    await suite.test('workspace: local proxy menu, bilingual drafts and empty trace navigation', async () => {
      await deliver({ type: 'proxy.status', proxy: { enabled: true, base_url: 'http://context.test' } });
      const prompt = page.locator('#task');
      const menu = page.locator('#proxyConnect');
      const starts = () => page.evaluate(() => window.sent.filter(message => message.type === 'start').length);
      assert.equal(await page.locator('.composer-welcome').isVisible(), true);
      if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/workspace-welcome.png` });
      await menu.locator('summary').click();
      await page.locator('#copyProxyCommand').click();
      assert.equal(await page.evaluate(() => window.copied), 'fixture-proxy-command');
      assert.match(await page.locator('#proxyCopyStatus').textContent(), /已复制/);
      await page.keyboard.press('Escape');
      assert.equal(await menu.getAttribute('open'), null);
      await page.locator('[data-starter="project"]').click();
      const draft = await prompt.inputValue();
      assert.match(draft, /项目/);
      assert.equal(await prompt.evaluate(el => document.activeElement === el), true);
      assert.equal(await page.locator('.composer-starters').isVisible(), false);
      await page.locator('#languageToggle').click();
      assert.equal(await prompt.inputValue(), draft);
      assert.match(await page.locator('#modelCatalogStatus').textContent(), /2 models/);
      await prompt.fill('');
      await page.locator('[data-starter="review"]').click();
      assert.match(await prompt.inputValue(), /Review/);
      assert.equal(await starts(), 0);
      await prompt.fill('');
      await page.locator('#languageToggle').click();
      await page.locator('[data-app-tab="visualization"]').click();
      await page.locator('[data-trace-target="input"]').click();
      assert.equal(await prompt.evaluate(el => document.activeElement === el), true);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('#renameSession').click();
      await page.locator('#renameInput').fill('PDF demo');
      await page.locator('.rename-save').click();
      assert.equal(await page.locator('#conversationStatus').textContent(), 'PDF demo');
      assert.equal(await page.locator('.workspace-directory').getAttribute('open'), null);
      await page.locator('#renameSession').click();
      await page.locator('#renameInput').fill('');
      await page.locator('.rename-save').click();
      await page.setViewportSize({ width: 1360, height: 960 });
    });
    await suite.test('composer: model above usage, upward menu, keyboard dismissal and long model IDs', async () => {
      const picker = page.locator('#modelPickerTrigger');
      const menu = page.locator('#modelPickerMenu');
      const usage = page.locator('#contextWindow > summary');
      assert.equal(await page.locator('.input-main-head .model-field').count(), 0);
      await picker.click();
      await menu.locator('[data-model-option="other-model"]').click();
      assert.equal(await page.locator('#model').inputValue(), 'other-model');
      assert.equal(await page.locator('#contextWindowValue').textContent(), '? / 475k');
      assert.match(await page.locator('#contextWindowBasis').textContent(), /500k × 95%/);
      assert.equal(await picker.evaluate(el => el === document.activeElement), true);
      await usage.click();
      await picker.click();
      assert.equal(await page.locator('#contextWindow').getAttribute('open'), null);
      const longId = 'model-' + 'long-id-'.repeat(15);
      await page.locator('#customModel').fill(longId);
      await page.locator('#customModel').press('Enter');
      assert.equal(await page.locator('#model').inputValue(), longId);
      for (const [width, height] of [[1360, 960], [1050, 690], [800, 810], [390, 844], [320, 640]]) {
        await page.setViewportSize({ width, height });
        await page.locator('#runTask').scrollIntoViewIfNeeded();
        await picker.click();
        const bounds = await page.evaluate(() => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const model = rect('#modelPickerTrigger');
          const usage = rect('#contextWindow > summary');
          const send = rect('#runTask');
          const menu = rect('#modelPickerMenu');
          return {
            aligned: Math.abs(model.left - usage.left) < 1 && model.bottom <= usage.top,
            fits: menu.left >= 0 && menu.right <= innerWidth && menu.top >= 0 && menu.bottom <= model.top,
            unclipped: Boolean(document.elementFromPoint(menu.left + 15, menu.top + 15)?.closest('#modelPickerMenu')),
            sendVisible: send.right <= innerWidth && send.left >= usage.right && send.bottom <= innerHeight,
            overflow: document.documentElement.scrollWidth > innerWidth
          };
        });
        assert.deepEqual(bounds, { aligned: true, fits: true, unclipped: true, sendVisible: true, overflow: false }, width + 'px composer');
        await page.keyboard.press('Escape');
        assert.equal(await menu.isVisible(), false);
        assert.equal(await picker.evaluate(el => el === document.activeElement), true);
      }
      await page.setViewportSize({ width: 1360, height: 960 });
      await picker.click();
      await menu.locator('[data-model-option=""]').click();
      assert.equal(await page.locator('#model').inputValue(), '');
      assert.equal(await page.locator('#contextWindowValue').textContent(), '? / 300k');
      assert.deepEqual(errors, []);
    });
    await suite.test('UI pass 1: pending and completed Markdown contrast in both themes', async () => {
      await page.locator('#task').fill('Read PDF page 15');
      await page.locator('#runTask').click();
      // The placeholder can appear before the mock socket delivers "started".
      await page.locator('.conversation-turn.pending [data-tool-activity-run="42"]').waitFor({ state: 'attached' });
      await page.locator('.role-pending.conversation-bubble .conversation-bubble-placeholder').waitFor();
      assert.equal(await page.locator('.composer-welcome').isVisible(), false);
      const placeholder = await contrast('.role-pending .conversation-bubble-text');
      assert.ok(placeholder.ratio >= 4.5, JSON.stringify(placeholder));
      await emit({ id: 'delta', runId: 42, type: 'model.response.delta', category: 'response', payload: { item_id: 'reply', delta: text } });
      await page.locator('.role-pending p strong').waitFor();
      assert.equal(await page.locator('.role-pending p strong').textContent(), 'PDF page 15');
      assert.equal(await page.locator('.role-pending table td').textContent(), '15');
      assert.equal(await page.locator('.role-pending ul ul strong').textContent(), 'Details');
      assert.equal(await page.locator('.role-pending blockquote p').textContent(), 'Note');
      assert.equal(await page.locator('.role-pending a').count(), 1);
      assert.equal(await page.locator('.role-pending.conversation-bubble .conversation-bubble-placeholder').count(), 0);
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForFunction((value) => document.body.dataset.inputTheme === value, scheme);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        for (const suffix of ['', ' p', ' li', ' p code', ' pre code', ' a']) {
          const values = await contrast(`.role-pending .conversation-bubble-text${suffix}`);
          assert.ok(values.ratio >= 4.5, `${scheme}${suffix} ${JSON.stringify(values)}`);
          assert.equal(values.opacity, '1');
        }
        if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/streaming-${scheme}.png` });
      }
      await page.locator('#inputThemeToggle').click();
      assert.equal(await page.locator('body').getAttribute('data-input-theme'), 'light');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.emulateMedia({ colorScheme: 'dark' });
      assert.equal(await page.locator('body').getAttribute('data-input-theme'), 'light');
      await page.locator('#inputThemeToggle').click();
      assert.equal(await page.locator('body').getAttribute('data-input-theme'), 'dark');
      const pending = await page.locator('.role-pending .conversation-bubble-text').evaluate(el => ({ html: el.innerHTML, color: getComputedStyle(el).color, fontSize: getComputedStyle(el).fontSize }));
      await emit({ id: 'reply-done', runId: 42, type: 'model.response.message', category: 'response', payload: { item_id: 'reply', text, message: { id: 'reply', type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] } } });
      await deliver({ type: 'status', status: { state: 'exited', cwd, exitCode: 0 } });
      await page.waitForFunction(() => !document.querySelector('.conversation-turn.pending'));
      const completed = await page.locator('.role-assistant .conversation-bubble-text').evaluate(el => ({ html: el.innerHTML, color: getComputedStyle(el).color, fontSize: getComputedStyle(el).fontSize }));
      assert.deepEqual(completed, pending);
      await page.locator('#inputThemeToggle').click();
    });
    await suite.test('trace map: each block opens its exact input, group links preserve the snapshot', async () => {
      const events = fixture();
      const first = events.find(event => event.id === 'q1').payload.request_body;
      const current = events.find(event => event.id === 'q5').payload.request_body;
      current.instructions = 'Keep the original page numbers.';
      first.input.unshift(
        { role: 'developer', content: 'Use the local project and cite the source file.' },
        { role: 'developer', content: '<skills_instructions>\n- pdf: Read a PDF file.\n</skills_instructions>' }
      );
      first.tools = [{ type: 'function', name: 'historical_tool' }];
      current.tools = [{ type: 'function', name: 'read_pdf', description: 'Read a single page.' }];
      await deliver({ type: 'snapshot', runId: 42, status: { state: 'exited', cwd }, events });
      await page.locator('[data-app-tab="visualization"]').click();
      const map = page.locator('.cx-input-map button');
      const inputs = (await copy()).context.input;
      assert.equal(inputs.length, 11);
      assert.deepEqual(await map.allTextContents(), await page.locator('.cx-sequence .cx-order').allTextContents());
      assert.equal(await page.locator('.cx-overview-counts [data-context-group="tools"] b').textContent(), '1');
      assert.deepEqual(await map.evaluateAll(items => items.map(item => item.dataset.kind)), ['system', 'system', 'message', ...Array(8).fill('tools')]);
      const overview = page.locator('.cx-paging [data-context-node="overview"]');
      for (const group of ['system', 'skills', 'tools', 'input']) {
        await page.locator(`.cx-overview-counts [data-context-group="${group}"]`).click();
        assert.ok(await page.locator('.cx-directory-list section').count() > 0, group);
        if (group === 'tools') assert.deepEqual(await page.locator('.cx-directory-list .cx-node span').allTextContents(), ['read_pdf']);
        await overview.click();
      }
      if (process.env.UI_SCREENSHOT_DIR) {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/trace-overview.png` });
      }
      for (const [index, input] of inputs.entries()) {
        await map.nth(index).click();
        assert.deepEqual(JSON.parse(await page.locator('.cx-reader .cx-raw pre').textContent()), input);
        await overview.click();
      }
      assert.deepEqual((await copy()).context.input, inputs);
      await page.locator('.app-tab[data-app-tab="input"]').click();
    });
    await suite.test('UI pass 2: snapshot scope, prewarm counts, earlier-call warning and exact raw JSON', async () => {
      await deliver({ type: 'snapshot', runId: 42, status: { state: 'exited', cwd }, events: fixture() });
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.equal(await page.evaluate(() => {
        const list = document.querySelector('.cx-call-list').getBoundingClientRect();
        const selected = document.querySelector('.cx-call[aria-pressed="true"]').getBoundingClientRect();
        return selected.top >= list.top - 1 && selected.bottom <= list.bottom + 1;
      }), true, 'Entering trace reveals the active request without scrolling the page');
      await page.locator('.cx-call[data-context-request="q1"]').click();
      assert.match(await page.locator('.cx-call-counts').textContent(), /5 次生成请求 · 1 次预热/);
      assert.match(await page.locator('.cx-request-head strong').textContent(), /生成请求 1 \/ 5/);
      assert.match(await page.locator('.cx-selection-warning').textContent(), /4/);
      assert.equal((await copy()).context.input.length, 1);
      await page.locator('[data-context-latest]').first().click();
      assert.equal(await page.locator('#followEvents').isChecked(), true);
      const snapshot = await copy();
      assert.equal(snapshot.format, 'codex-viewer.context.v2');
      assert.equal(snapshot.context.input.length, 9);
      assert.equal(snapshot.selection.generation_request_index, 5);
      assert.equal(snapshot.capture.reference_chain_resolved, true);
      const metrics = await page.locator('.cx-call[aria-pressed="true"] .cx-call-context').evaluate(el => ({ items: Number(el.dataset.contextItems), characters: Number(el.dataset.contextCharacters) }));
      assert.deepEqual(metrics, { items: snapshot.context.input.length, characters: JSON.stringify(snapshot.context.input).length });
      assert.ok(!JSON.stringify(snapshot).includes('Final answer'));
      await page.locator('[data-context-scope="sent"]').click();
      assert.deepEqual(await copy(), fixture().find(e => e.id === 'q5').payload.request_body);
      assert.equal(await page.locator('#followEvents').isChecked(), true);
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
      await page.locator('[data-context-node="json"]').first().click();
      assert.equal(await page.locator('#followEvents').isChecked(), true);
    });
    await suite.test('UI pass 3: live follow, pinned history, languages and responsive layout', async () => {
      await emit(req('q6', [{ role: 'user', content: 'Next user request' }], { previous_response_id: 'r5' }));
      await page.waitForFunction(() => document.querySelector('.cx-call[aria-pressed="true"]')?.dataset.contextRequest === 'q6');
      assert.equal(await page.locator('.cx-json-tree').count(), 1);
      assert.equal((await copy()).context.input.length, 11);
      await page.locator('.cx-call[data-context-request="q1"]').click();
      assert.equal(await page.locator('#followEvents').isChecked(), false);
      await emit(done('r6', []));
      await emit(req('q7', [{ role: 'user', content: 'Another turn' }], { previous_response_id: 'r6' }));
      assert.equal((await copy()).selection.request_id, 'q1');
      assert.equal((await copy()).selection.later_generation_requests, 6);
      await page.locator('[data-context-latest]').first().click();
      assert.equal((await copy()).selection.request_id, 'q7');
      await page.locator('#languageToggle').click();
      assert.match(await page.locator('.cx-call-counts').textContent(), /7 generation requests/);
      for (const width of [320, 390, 760, 1360]) {
        await page.setViewportSize({ width, height: 844 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}px overflow`);
      }
      assert.deepEqual(errors, []);
    });
    await suite.test('UI pass 4: event refresh preserves search selection, disclosures and scroll', async () => {
      await page.locator('[data-context-node="overview"]').first().click();
      await page.locator('#contextNodeSearch').fill('result');
      const before = await page.evaluate(() => {
        const input = document.querySelector('#contextNodeSearch');
        input.setSelectionRange(1, 4, 'backward');
        document.querySelector('[data-context-directory="input"]').open = false;
        document.querySelector('.cx-reader').scrollTop = 170;
        return document.querySelector('.cx-reader').scrollTop;
      });
      await emit({ id: 'boundary-refresh-1', runId: 42, type: 'turn.started', payload: {} });
      assert.deepEqual(await page.evaluate(() => {
        const input = document.querySelector('#contextNodeSearch');
        return { focused: document.activeElement === input, selection: [input.selectionStart, input.selectionEnd, input.selectionDirection], open: document.querySelector('[data-context-directory="input"]').open, top: document.querySelector('.cx-reader').scrollTop };
      }), { focused: true, selection: [1, 4, 'backward'], open: false, top: before });
      await page.locator('#languageToggle').click();
      assert.equal(await page.locator('[data-context-directory="input"]').getAttribute('open'), null);
      assert.equal(await page.locator('#contextNodeSearch').inputValue(), 'result');
      await page.locator('#languageToggle').click();
      await page.locator('#contextNodeSearch').fill('');
      await page.locator('[data-context-node="json"]').first().click();
      const node = page.locator('.jt-node').filter({ has: page.locator(':scope > summary > .jt-key', { hasText: 'context' }) }).first();
      await node.locator(':scope > summary').focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => [...document.querySelectorAll('.jt-node')].some(el => el.dataset.jsonPath === '["context"]' && !el.open));
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => [...document.querySelectorAll('.jt-node')].some(el => el.dataset.jsonPath === '["context"]' && el.open));
      await emit({ id: 'boundary-refresh-2', runId: 42, type: 'turn.started', payload: {} });
      assert.equal(await page.evaluate(() => document.activeElement.parentElement.dataset.jsonPath), '["context"]');
      assert.equal(await node.getAttribute('open'), '');
    });
    await suite.test('UI pass 5: JSON expansion, mode persistence, exact download and clipboard recovery', async () => {
      await page.locator('[data-json-tree-action="expand"]').click();
      await page.waitForFunction(() => document.querySelectorAll('.jt-node:not([open])').length === 0);
      await page.locator('[data-json-tree-action="collapse"]').click();
      assert.equal(await page.locator('.jt-node[open]').count(), 0);
      await page.locator('[data-json-tree-action="level"]').click();
      assert.equal(await page.locator('.jt-node[open]').count(), 1);
      await page.locator('[data-json-mode="source"]').click();
      await emit({ id: 'boundary-refresh-3', runId: 42, type: 'turn.started', payload: {} });
      assert.equal(await page.locator('.cx-full-json').isVisible(), true);
      const expected = JSON.parse(await page.locator('.cx-full-json').textContent());
      await page.evaluate(() => { window.clipboardFault = true; });
      await page.locator('[data-context-json="copy"]').click();
      await page.waitForFunction(() => /失败|Copy failed/.test(document.querySelector('.cx-copy-status').textContent));
      assert.equal(await page.locator('[data-context-json="copy"]').isEnabled(), true);
      await page.evaluate(() => { window.clipboardFault = false; });
      assert.deepEqual(await copy(), expected);
      const downloadPromise = page.waitForEvent('download');
      await page.locator('[data-context-json="download"]').click();
      const download = await downloadPromise;
      assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), expected);
      for (const width of [390, 760, 1360]) {
        await page.setViewportSize({ width, height: 844 });
        await page.locator('[data-context-latest]').first().click();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        const bounds = await page.locator('.cx-reader').boundingBox();
        assert.ok(bounds.height >= 100, `${width}px reader is usable: ${JSON.stringify(bounds)}`);
        if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/context-final-${width}.png` });
      }
      await page.setViewportSize({ width: 1200, height: 730 });
      await page.locator('.cx-reader').evaluate(el => { el.scrollTop = 0; });
      const visibleJson = await page.evaluate(() => {
        const reader = document.querySelector('.cx-reader').getBoundingClientRect();
        const source = document.querySelector('.cx-full-json').getBoundingClientRect();
        return Math.min(reader.bottom, source.bottom) - Math.max(reader.top, source.top);
      });
      assert.ok(visibleJson >= 50, `JSON visible on short desktop without scrolling: ${visibleJson}px`);
      assert.deepEqual(errors, []);
    });
    await suite.test('usage breakdown: distinct metrics, five categories, themes, mobile and dismissal', async () => {
      if (await page.locator('html').getAttribute('lang') === 'en') await page.locator('#languageToggle').click();
      const request = req('usage', [{ role: 'user', content: [{ type: 'input_text', text: 'Read the PDF' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] }], {
        instructions: 'Base instruction. <skills_instructions>Use the PDF skill.</skills_instructions>',
        tools: [{ type: 'function', name: 'exec', description: 'Run shell commands' }, { type: 'function', name: 'mcp__docs__read', description: 'Read documentation' }]
      });
      await emit({ id: 'wire-usage', runId: 42, type: 'network.ws.frame', request_id: 'fixture-socket', body_json: request.payload.request_body });
      await emit(request);
      const response = done('usage-result', []);
      response.payload.response.usage = { input_tokens: 190000, output_tokens: 5000, total_tokens: 195000 };
      await emit(response);
      await page.locator('.app-tab[data-app-tab="input"]').click();
      await page.locator('#contextWindow > summary').click();
      await page.locator('.context-usage-legend li[data-category="skills"] .context-usage-tokens[data-count]').waitFor();
      assert.equal(await page.locator('#contextWindowPercent').textContent(), '65.0%');
      assert.match(await page.locator('.context-usage-caption').textContent(), /Token 估算/);
      const expected = ['Base instruction. ', JSON.stringify(request.payload.request_body.tools[0]), 'Read the PDF',
        JSON.stringify(request.payload.request_body.tools[1]), '<skills_instructions>Use the PDF skill.</skills_instructions>'].map(s => countTokens(s));
      assert.deepEqual(await page.locator('.context-usage-tokens').allTextContents(), expected.map(String));
      const total = expected.reduce((sum, n) => sum + n);
      assert.deepEqual(await page.locator('.context-usage-share').allTextContents(), expected.map(n => (100 * n / total).toFixed(1) + '%'));
      await page.locator('#contextUsageSwitch').click();
      assert.match(await page.locator('.context-usage-caption').textContent(), /字符占比/);
      assert.equal(await page.locator('.context-usage-legend li').count(), 5);
      const colors = await page.locator('.context-usage-dot').evaluateAll(els => els.map(el => getComputedStyle(el).backgroundColor));
      assert.equal(new Set(colors).size, 5);
      const snapshot = await page.locator('.context-usage-chars').allTextContents();
      assert.ok(snapshot.every(text => /字符/.test(text)));
      await page.locator('#contextUsageSwitch').click();
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForFunction(value => document.body.dataset.inputTheme === value, scheme);
        if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/usage-${scheme}.png` });
      }
      await page.locator('.context-window-close').click();
      assert.equal(await page.locator('#contextWindow').getAttribute('open'), null);
      assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#contextWindow > summary')), true);
      await page.locator('#contextWindow > summary').click();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#contextWindow').getAttribute('open'), null);
      await page.locator('#languageToggle').click();
      await page.locator('#contextWindow > summary').click();
      await page.locator('.context-usage-legend li[data-category="skills"] .context-usage-tokens[data-count]').waitFor();
      assert.match(await page.locator('.context-usage-caption').textContent(), /estimated tokens/);
      await page.locator('#contextUsageSwitch').click();
      assert.match(await page.locator('.context-usage-caption').textContent(), /character share/);
      assert.ok((await page.locator('.context-usage-chars').allTextContents()).every(text => /chars/.test(text)));
      await page.locator('#contextUsageSwitch').click();
      await page.setViewportSize({ width: 390, height: 844 });
      const bounds = await page.locator('.context-window-popover').boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 0 && bounds.y + bounds.height <= 844, JSON.stringify(bounds));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/usage-mobile.png` });
      await page.locator('.app-tab[data-app-tab="input"]').click();
      assert.equal(await page.locator('#contextWindow').getAttribute('open'), null);
      await page.setViewportSize({ width: 1200, height: 730 });
      await page.locator('#languageToggle').click();
      assert.deepEqual(errors, []);
    });
    await suite.test('conversation-linked trace: new, live, history, exports and reload stay isolated', async () => {
      await page.setViewportSize({ width: 1200, height: 730 });
      if (await page.locator('html').getAttribute('lang') === 'en') await page.locator('#languageToggle').click();
      const oldSession = await page.locator('.history-session[aria-current="true"]').getAttribute('data-history-session');
      const oldEvents = captured.slice();
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.equal(await page.locator('.cx-call[data-context-request="usage"]').count(), 1);
      await page.locator('#newSession').click();
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.equal(await page.locator('#traceSessionScope').inputValue(), 'conversation');
      assert.equal(await page.locator('.cx-call').count(), 0);
      assert.match(await page.locator('.context-empty').textContent(), /当前会话暂无请求/);
      const late = { id: 'late-old', runId: 42, type: 'model.response.delta', payload: { delta: 'Old thread still streaming' } };
      await emit(late);
      assert.equal(await page.locator('.cx-call').count(), 0);
      await page.locator('[data-trace-target="all"]').click();
      assert.equal(await page.locator('#traceSessionScope').inputValue(), 'all');
      assert.equal(await page.locator('.cx-call[data-context-request="usage"]').count(), 1);
      await page.locator('.app-tab[data-app-tab="input"]').click();
      await page.locator(`.history-session[data-history-session="${oldSession}"]`).click();
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.equal(await page.locator('#traceSessionScope').inputValue(), 'conversation');
      assert.equal(await page.locator('.cx-call[data-context-request="usage"]').count(), 1);
      await page.locator('#newSession').click();
      await page.evaluate(events => { window.nextRun = 43; window.resumeEvents = events; }, [...oldEvents, late]);
      await page.locator('.app-tab[data-app-tab="input"]').click();
      await page.locator('#task').fill('Second session');
      await page.locator('#runTask').click();
      await page.waitForFunction(() => document.querySelector('.conversation-turn.pending [data-tool-activity-run="43"]'));
      const second = { ...req('second', [{ role: 'user', content: 'Second session' }]), runId: 43 };
      await emit({ id: 'wire-second', runId: 43, type: 'network.ws.frame', request_id: 'fixture-socket', body_json: second.payload.request_body });
      await emit(second);
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.equal(await page.locator('.cx-call').count(), 1);
      assert.equal(await page.locator('.cx-call[data-context-request="second"]').count(), 1);
      assert.equal((await copy()).selection.request_id, 'second');
      await page.locator('[data-view-tab="timeline"]').click();
      const downloadPromise = page.waitForEvent('download');
      await page.locator('#exportTrace').click();
      const downloaded = JSON.parse(await readFile(await (await downloadPromise).path(), 'utf8'));
      assert.equal(downloaded.conversation_scope, 'conversation');
      assert.equal(downloaded.stats_scope, 'retained-conversation');
      assert.equal(downloaded.run_stats.event_count, downloaded.events.length);
      assert.equal(downloaded.run_stats.generation_count, 1);
      assert.ok(downloaded.events.every(event => event.runId === 43));
      await emit({ id: 'second-reply', runId: 43, type: 'model.response.message', payload: { text: 'Second answer' } });
      await deliver({ type: 'status', status: { state: 'exited', cwd, exitCode: 0 } });
      const restored = captured.slice();
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#workspaceGuard').dataset.state === 'ready');
      await deliver({ type: 'snapshot', runId: 43, status: { state: 'exited', cwd }, events: restored });
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.equal(await page.locator('.cx-call').count(), 1);
      assert.equal(await page.locator('.cx-call[data-context-request="second"]').count(), 1);
      assert.deepEqual(errors, []);
    });
    await suite.test('failed image launch stays visible across reload and restores text plus attachments without sending', async () => {
      await page.locator('.app-tab[data-app-tab="input"]').click();
      await page.locator('#newSession').click();
      const file = { id: 'failed-image', name: 'architecture.png', original_name: 'architecture.png', kind: 'image', path: '/tmp/image-fixture.png', mime_type: 'image/png', size: 100 };
      await page.route('http://context.test/api/attachments', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ attachments: [file] }) }));
      await page.locator('#imageInput').setInputFiles({ name: 'architecture.png', mimeType: 'image/png', buffer: await readFile(new URL('../public/assets/codex-light.png', import.meta.url)) });
      await page.locator('#attachmentList [data-status="ready"]').waitFor();
      await page.evaluate(() => { window.nextRun = 44; window.resumeEvents = []; });
      await page.locator('#task').fill('Describe this image');
      await page.locator('#runTask').click();
      await page.waitForFunction(() => document.querySelector('.pending [data-tool-activity-run="44"]'));
      const failure = { id: 'failed-image-run', runId: 44, category: 'error', type: 'session.failed', payload: { error: 'No prompt provided via stdin.', exit_code: 1 } };
      await emit(failure);
      await deliver({ type: 'status', status: { state: 'failed', exitCode: 1, error: failure.payload.error, cwd } });
      await page.locator('.conversation-failure').waitFor();
      assert.match(await page.locator('.conversation-failure').textContent(), /No prompt provided via stdin/);
      assert.equal(await page.locator('.role-assistant').count(), 0, 'Failure is not manufactured assistant prose');
      assert.equal(await page.locator('#runAlert').isHidden(), true, 'No duplicate global failure');
      assert.equal(await page.locator('.conversation-failure pre').isHidden(), true);
      await page.locator('.conversation-failure summary').click();
      await page.locator('.conversation-failure [data-copy-error]').click();
      assert.equal(await page.evaluate(()=>window.copied),failure.payload.error);
      const oldSession = await page.locator('.history-session[aria-current="true"]').getAttribute('data-history-session');
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#workspaceGuard').dataset.state === 'ready');
      assert.match(await page.locator('.conversation-failure').textContent(), /No prompt provided via stdin/);
      await page.locator('#task').fill('Unsaved draft');
      await page.locator('[data-restore-turn]').click();
      assert.equal(await page.locator('#task').inputValue(), 'Unsaved draft');
      await page.locator('#task').fill('');
      const before = await page.evaluate(() => window.sent.filter(value => value.type === 'start').length);
      await page.locator('[data-restore-turn]').click();
      assert.equal(await page.locator('#task').inputValue(), 'Describe this image');
      assert.equal(await page.locator('#attachmentList [data-status="ready"]').count(), 1);
      assert.equal(await page.locator(`.history-session[data-history-session="${oldSession}"]`).count(), 1);
      assert.equal(await page.evaluate(() => window.sent.filter(value => value.type === 'start').length), before);
      if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/image-input-restored.png` });
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.deepEqual(errors, []);
    });
    await suite.test('compact snapshot replays in order, virtualizes the timeline and clears stale alerts', async () => {
      await page.locator('#traceSessionScope').selectOption('all');
      const rows=Array.from({length:600},(_,i)=>({id:'entry'+i,runId:45,type:'session.request',category:'request',summary:'Entry '+i,payload:{}}));
      await deliver({type:'snapshot.chunk', events:rows.slice(0,400)});
      await deliver({type:'snapshot', runId:45, status:{state:'running',cwd}, events:rows.slice(400)});
      await page.locator('[data-view-tab="timeline"]').click();
      await page.locator('#eventList .event-viewport').waitFor();
      assert.ok(await page.locator('#eventList .event-item').count()<60);
      await page.locator('#eventList').evaluate(list=>{list.scrollTop=0;list.dispatchEvent(new Event('scroll'));});
      await page.waitForFunction(()=>document.querySelector('#eventList .event-item')?.getAttribute('aria-pressed')==='false');
      await emit({id:'err',runId:45,type:'network.error',category:'network',message:'certificate error'});
      await page.locator('#runAlert').waitFor();
      await emit({id:'ok',runId:45,type:'turn.completed',category:'usage'});
      await page.locator('#runAlert').waitFor({state:'hidden'});
      await page.locator('[data-view-tab="request"]').click();
      assert.deepEqual(errors,[]);
    });
    await suite.test('Skills and Tools show unique rows and retain both request links and the exact input', async () => {
      const tool = { type: 'function', name: 'read_pdf', description: 'Read page' };
      const injection = { type: 'additional_tools', tools: [{ type: 'namespace', name: 'files', tools: [tool] }] };
      const skills = { role: 'developer', content: '<skills_instructions>\n- pdf: Read a PDF\n- chart: Plot data\n</skills_instructions>' };
      const input = [skills, injection];
      const events = [req('first', input), done('parent', []), req('second', input, { previous_response_id: 'parent' })];
      await deliver({ type: 'snapshot', runId: 42, status: { state: 'exited', cwd }, events });
      await page.locator('#traceSessionScope').selectOption('all');
      await page.locator('.cx-call[data-context-request="second"]').click();
      for (const [group, names] of [['skills', ['pdf', 'chart']], ['tools', ['files.read_pdf']]]) {
        const layer = page.locator('.cx-overview-counts [data-context-group="' + group + '"]');
        assert.equal(await layer.locator('b').textContent(), String(names.length));
        await layer.click();
        const rows = page.locator('.cx-directory-list .cx-node');
        assert.deepEqual(await rows.locator('span').allTextContents(), names);
        assert.equal(await rows.first().locator('small').textContent(), '×2');
        await rows.first().click();
        await page.locator('.cx-sources summary').click();
        assert.deepEqual(await page.locator('.cx-sources button').evaluateAll(items => items.map(item => item.dataset.contextRequest)), ['first','second']);
        await page.locator('.cx-paging [data-context-node="overview"]').click();
      }
      assert.deepEqual((await copy()).context.input, [...input, ...input]);
      assert.deepEqual(errors, []);
    });
    await suite.test('instruction groups and bilingual registry link to original inputs without changing the wire JSON', async () => {
      if (await page.locator('html').getAttribute('lang') === 'en') await page.locator('#languageToggle').click();
      const developer = content => ({ role: 'developer', content });
      const registry = verb => developer(`<tools>\n${verb} deferred tool namespaces:\n- mcp__rea: Local inspection\n</tools>`);
      const blocks = [
        '<skills_instructions>\n- review: Review a change\n</skills_instructions>',
        '<permissions instructions>Read only</permissions instructions>',
        '<tools>\nDeferred tool namespaces:\n- docs: Read documentation\n- clock: Current time\n</tools>'
      ].map(text => ({ type: 'input_text', text }));
      const input = [developer('Base rules'), developer(blocks), developer('<multi_agent_role>Reviewer</multi_agent_role>'),
        developer('<multi_agent_mode>Default</multi_agent_mode>'), registry('Added'), registry('Removed')];
      const next = req('registry-next', [registry('Added')], { previous_response_id: 'registry-parent', tools: [{ name: 'read_file' }] });
      const first = req('registry-first', input);
      const wire = item => ({ id: item.payload.source_event_id, runId: 42, type: 'network.ws.frame',
        category: 'network', request_id: 'fixture-socket', body_json: item.payload.request_body });
      await deliver({ type: 'snapshot', runId: 42, status: { state: 'exited', cwd },
        events: [wire(first), first, done('registry-parent', []), wire(next), next] });
      await page.locator('.cx-call[data-context-request="registry-next"]').click();
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
      const overview = page.locator('.cx-paging [data-context-node="overview"]');
      const openGroup = group => page.locator('.cx-overview-counts [data-context-group="' + group + '"]').click();
      for (const [group, count] of Object.entries({ system: 1, skills: 1, permissions: 1, agents: 2, tools: 1, registry: 4 })) {
        assert.equal(await page.locator('.cx-overview-counts [data-context-group="' + group + '"] b').innerText(), String(count));
        assert.equal(await page.locator('[data-context-directory="' + group + '"] summary b').innerText(), String(count));
      }
      await openGroup('permissions');
      await page.locator('.cx-directory-list .cx-node').click();
      assert.deepEqual(JSON.parse(await page.locator('.cx-raw pre').textContent()), blocks[1]);
      await page.locator('.cx-layer-links [data-context-node="input:1"]').click();
      assert.deepEqual(JSON.parse(await page.locator('.cx-raw pre').textContent()), input[1]);
      await overview.click();
      await openGroup('registry');
      const rows = page.locator('.cx-registry-row');
      assert.deepEqual(await rows.locator('strong').allTextContents(), ['初始工具目录 · 2 个命名空间', '新增声明', '移除声明', '恢复声明']);
      await page.locator('#contextNodeSearch').fill('mcp__rea');
      assert.equal(await page.locator('[data-context-directory="registry"] .cx-node').count(), 3);
      assert.deepEqual(await rows.locator('strong').allTextContents(), ['新增声明', '移除声明', '恢复声明']);
      assert.deepEqual((await copy()).context.input, [...input, ...next.payload.request_body.input]);
      await page.locator('#contextNodeSearch').fill('');
      await page.setViewportSize({ width: 1360, height: 930 });
      await page.locator('.cx-paging [data-context-node="overview"]').click();
      assert.equal(await page.locator('.cx-input-map [data-kind="registry"]').count(), 3);
      if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/registry-overview.png` });
      await openGroup('registry');
      await page.mouse.move(0, 0);
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForFunction(value => document.body.dataset.inputTheme === value, scheme);
        if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/registry-${scheme}.png` });
      }
      await rows.last().click();
      assert.deepEqual(JSON.parse(await page.locator('.cx-raw pre').textContent()), next.payload.request_body.input[0]);
      assert.equal(await page.locator('.cx-provenance [data-context-request]').getAttribute('data-context-request'), next.id);
      await page.locator('.cx-layer-links [data-context-group="registry"]').click();
      await page.locator('#languageToggle').click();
      assert.equal(await rows.last().locator('strong').innerText(), 'Declaration restored');
      await page.setViewportSize({ width: 390, height: 844 });
      await rows.last().scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/registry-mobile.png` });
      await page.setViewportSize({ width: 1360, height: 960 });
      await page.locator('#languageToggle').click();
      assert.deepEqual((await copy()).context.input, [...input, ...next.payload.request_body.input]);
      await page.locator('.cx-scope [data-context-scope="sent"]').click();
      await openGroup('registry');
      assert.deepEqual(await rows.locator('strong').allTextContents(), ['新增声明']);
      assert.deepEqual(await copy(), next.payload.request_body);
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
      assert.deepEqual(errors, []);
    });
    await suite.test('issue 17: show registry changes before the reply, then append the reply outside the input count', async () => {
      const first = req('order-first', [
        { type: 'additional_tools', role: 'developer', tools: [] },
        { role: 'developer', content: 'Project instructions' },
        { role: 'developer', content: '<tools>Deferred tool namespaces:\n- docs: Read\n</tools>' },
        { role: 'developer', content: '<multi_agent_role>Reviewer</multi_agent_role>' },
        { role: 'developer', content: '<multi_agent_mode>Default</multi_agent_mode>' },
        { role: 'user', content: 'Project context' },
        { role: 'user', content: 'Check the build' },
        { type: 'configuration_update' }
      ]);
      const actions = [
        { type: 'message', role: 'assistant', phase: 'commentary', content: 'Checking the build now.' },
        { type: 'custom_tool_call', name: 'exec', call_id: 'build', input: 'build status' }
      ];
      const names = Array.from({ length: 9 }, (_, i) => '- service_' + i + ': Read').join('\n');
      const delta = [
        { type: 'custom_tool_call_output', call_id: 'build', output: 'ok' },
        { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<tools>Added deferred tool namespaces:\n' + names + '\n</tools>' }] }
      ];
      const next = req('order-next', delta, { previous_response_id: 'order-parent' });
      const wire = item => ({ id: item.payload.source_event_id, runId: 42, request_id: 'fixture-socket',
        type: 'network.ws.frame', category: 'network', body_json: item.payload.request_body });
      const itemDone = response_id => (item, index) => ({
        id: response_id + '-item-' + index, runId: 42, type: 'model.response.item', category: 'response',
        payload: { transport_request_id: 'fixture-socket', response_id, output_source: 'output_item.done', item }
      });
      await deliver({ type: 'snapshot', runId: 42, status: { state: 'running', cwd },
        events: [wire(first), first, ...actions.map(itemDone('order-parent')), done('order-parent', actions)] });
      await page.locator('#followEvents').check();
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
      await emit(wire(next));
      await emit(next);
      const rows = page.locator('.cx-sequence > li');
      await rows.nth(11).waitFor({ timeout: 4000 });
      assert.equal(await rows.count(), 12);
      assert.match(await rows.nth(8).innerText(), /进度说明/);
      assert.match(await rows.nth(10).innerText(), /custom_tool_call_output/);
      assert.match(await rows.nth(11).innerText(), /新增声明 · 9 个命名空间/);
      assert.equal(await rows.nth(10).locator('.cx-sequence-state').innerText(), '请求 02 · 本次发送');
      assert.equal(await rows.nth(11).locator('.cx-sequence-state').innerText(), '请求 02 · 本次发送');
      assert.match(await rows.nth(11).innerText(), /工具注册表 · input\[1\]/);
      assert.equal(await page.locator('.cx-reply').count(), 0);
      const before = await copy();
      assert.deepEqual(before.context.input, [...first.payload.request_body.input, ...actions, ...delta]);
      const final = { type: 'message', role: 'assistant', phase: 'final_answer', content: 'Build **passed**.' };
      await emit(done('order-response', [final]));
      const reply = page.locator('.cx-sequence > li:last-child .cx-reply');
      await reply.waitFor({ timeout: 4000 });
      assert.equal(await rows.count(), 13);
      assert.equal(await page.locator('.cx-input-map button').count(), 12);
      assert.equal(await page.locator('.cx-reply').count(), 1);
      assert.equal(await reply.locator('strong').innerText(), 'passed');
      assert.equal(await reply.locator('.cx-role').innerText(), 'assistant');
      assert.deepEqual((await copy()).context.input, before.context.input);
      await reply.locator('summary').click();
      await page.locator('[data-jump-reply]').click();
      assert.ok(await reply.locator('strong').isVisible());
      assert.equal(await page.evaluate(() => document.activeElement.matches('.cx-reply > summary')), true);
      if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/registry-reply.png` });
      await page.locator('#languageToggle').click();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-jump-reply]').click();
      assert.match(await rows.nth(8).innerText(), /Progress update/);
      assert.match(await rows.nth(11).innerText(), /Tool Registry · input\[1\]/);
      assert.match(await rows.nth(11).innerText(), /Declaration added/);
      assert.equal(await rows.nth(11).locator('.cx-sequence-state').innerText(), 'Request 02 · Sent this time');
      assert.match(await reply.innerText(), /Model reply/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/registry-reply-mobile.png` });
      await page.setViewportSize({ width: 1360, height: 960 });
      await page.locator('#languageToggle').click();
      await page.locator('.cx-scope [data-context-scope="sent"]').click();
      assert.equal(await rows.count(), 2);
      assert.equal(await page.locator('.cx-reader').evaluate(el => el.scrollTop), 0);
      assert.deepEqual(await copy(), next.payload.request_body);
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
      // A full resend can put another registry change after the previous final
      // answer. Keep its position rather than grouping all notices together.
      const later = req('order-later', [...before.context.input, final,
        { role: 'developer', content: '<tools>Removed deferred tool namespaces:\n- service_1\n</tools>' },
        { role: 'user', content: 'Check again' },
        { type: 'configuration_update' }
      ]);
      await emit(wire(later));
      await emit(later);
      await rows.nth(14).waitFor({ timeout: 4000 });
      assert.match(await rows.nth(12).innerText(), /最终回答/);
      assert.match(await rows.nth(13).innerText(), /移除声明 · service_1/);
      assert.match(await rows.nth(14).innerText(), /Check again/);
      assert.equal(await page.locator('.cx-reply').count(), 0);
      assert.deepEqual((await copy()).context.input, later.payload.request_body.input);
      const followup = [actions[0], { ...actions[1], call_id: 'retry' }];
      const results = [{ ...delta[0], call_id: 'retry' }, delta[1]];
      const last = req('order-last', results, { previous_response_id: 'later-response' });
      for (const event of followup.map(itemDone('later-response'))) await emit(event);
      await emit(done('later-response', followup));
      await emit(wire(last));
      await emit(last);
      await rows.nth(19).waitFor({ timeout: 4000 });
      assert.equal(await rows.count(), 20);
      assert.match(await rows.nth(16).innerText(), /进度说明/);
      assert.match(await rows.nth(19).innerText(), /工具注册表 · input\[1\]/);
      const continued = await copy();
      assert.deepEqual(continued.context.input, [...later.payload.request_body.input, ...followup, ...results]);
      assert.deepEqual(continued.provenance.input_sources.slice(-4).map(s => s.origin), ['response', 'response', 'sent', 'sent']);
      await deliver({ type: 'status', status: { state: 'exited', cwd, exitCode: 0 } });
      assert.deepEqual(errors, []);
    });
    await suite.test('follow stays on the new request when an older completion arrives last in the batch', async () => {
      const older = { ...req('old-request', ['old']), runId: 41 };
      const current = req('new-request', [{ role: 'developer', content: [
        { type: 'input_text', text: '<tools>Added deferred tool namespaces:\n- demo: Read\n</tools>' },
        { type: 'input_text', text: '<tools>Removed deferred tool namespaces:\n- demo\n</tools>' }
      ] }]);
      const late = { ...done('late', []), runId: 41 };
      late.payload.thread_id = metadata.thread_id;
      await page.locator('#traceSessionScope').selectOption('all');
      await deliver({ type: 'snapshot', runId: 42, status: { state: 'running', cwd }, events: [older] });
      await page.locator('#followEvents').check();
      await page.evaluate(events => {
        for (const event of events) window.testSocket.deliver({ type: 'codex.event', event });
      }, [current, late]);
      const active = page.locator('.cx-call[aria-pressed="true"]');
      const registry = page.locator('.cx-sequence .cx-registry-blocks small');
      await registry.first().waitFor({ timeout: 4000 });
      assert.equal(await active.getAttribute('data-context-request'), current.id);
      assert.deepEqual(await registry.allTextContents(), ['工具注册表 · input[0].content[0]', '工具注册表 · input[0].content[1]']);
      assert.equal(await page.locator('.cx-reply').count(), 0);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('#languageToggle').click();
      assert.deepEqual(await registry.allTextContents(), ['Tool Registry · input[0].content[0]', 'Tool Registry · input[0].content[1]']);
      assert.ok(await registry.evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth)));
      await page.setViewportSize({ width: 1360, height: 960 });
      await page.locator('#languageToggle').click();
      await page.locator('.cx-call[data-context-request="old-request"]').click();
      await emit(done('new-response', [{ type: 'message', role: 'assistant', content: 'answer' }]));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await active.getAttribute('data-context-request'), older.id);
      await page.locator('#followEvents').check();
      await page.locator('#traceSessionScope').selectOption('conversation');
      await deliver({ type: 'status', status: { state: 'exited', cwd, exitCode: 0 } });
      assert.deepEqual(errors, []);
    });
    await suite.test('mixed registry actions share one wire block, not search matches or copied text', async () => {
      const add = 'Added deferred tool namespaces:\n- alpha: Read';
      const remove = 'Removed deferred tool namespaces:\n- beta: Inspect';
      const input = [{ role: 'developer', content: [{ type: 'input_text', text: `<tools>\n${add}\n${remove}\n</tools>` }] }];
      const mixed = req('mixed-registry', input);
      await page.locator('#traceSessionScope').selectOption('all');
      await deliver({ type: 'snapshot', runId: 42, status: { state: 'exited', cwd }, events: [mixed] });
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
      assert.equal(await page.locator('.cx-sequence > li').count(), 1);
      assert.equal(await page.locator('.cx-input-map button').count(), 1);
      await page.locator('.cx-overview-counts [data-context-group="registry"]').click();
      const rows = page.locator('.cx-registry-row');
      assert.deepEqual(await rows.locator('strong').allTextContents(), ['新增声明', '移除声明']);
      assert.deepEqual(await rows.locator('code').allTextContents(), ['alpha', 'beta']);
      await page.locator('#languageToggle').click();
      assert.deepEqual(await rows.locator('strong').allTextContents(), ['Declaration added', 'Declaration removed']);
      await page.locator('#languageToggle').click();
      for (const [name, section] of [['alpha', add], ['beta', remove]]) {
        await page.locator('#contextNodeSearch').fill(name);
        assert.equal(await rows.count(), 1);
        await rows.click();
        await page.locator('[data-context-copy]').click();
        assert.equal(await page.evaluate(() => window.copied), section);
        assert.deepEqual(JSON.parse(await page.locator('.cx-raw pre').textContent()), input[0]);
        await page.locator('.cx-layer-links [data-context-group="registry"]').click();
      }
      await page.locator('#contextNodeSearch').fill('');
      const snapshot = await copy();
      assert.equal(snapshot.metrics.context_input_items, 1);
      assert.deepEqual(snapshot.context.input, input);
      await page.locator('.cx-scope [data-context-scope="sent"]').click();
      assert.deepEqual(await copy(), mixed.payload.request_body);
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
      await page.locator('#traceSessionScope').selectOption('conversation');
      assert.deepEqual(errors, []);
    });
    await suite.test('private capture replay: every PDF inference export matches the independently audited input', {
      skip: !process.env.CONTEXT_CAPTURE_FILE || !process.env.CONTEXT_AUDIT_FILE
    }, async () => {
      const capture = JSON.parse(await readFile(process.env.CONTEXT_CAPTURE_FILE, 'utf8'));
      const audit = JSON.parse(await readFile(process.env.CONTEXT_AUDIT_FILE, 'utf8'));
      const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
      await deliver({ type: 'snapshot', runId: 5, status: { state: 'exited', cwd }, events: capture.events, capture: capture.capture });
      await page.locator('#traceSessionScope').selectOption('all');
      if (await page.locator('html').getAttribute('lang') === 'en') await page.locator('#languageToggle').click();
      for (const point of audit.requests) {
        await page.locator(`.cx-call[data-context-request="${point.request_id}"]`).click();
        await page.locator('.cx-scope [data-context-scope="linked"]').click();
        const snapshot = await copy();
        assert.equal(snapshot.capture.reference_chain_resolved, true);
        assert.equal(snapshot.capture.current_request_source_available, true);
        assert.equal(snapshot.capture.all_referenced_wire_sources_available, true);
        assert.equal(snapshot.selection.generation_request_index, point.generation);
        assert.equal(snapshot.metrics.context_input_characters, point.context_input_chars);
        assert.equal(hash(snapshot.context.input), point.context_sha256);
        await page.locator('[data-context-scope="sent"]').click();
        const raw = capture.events.find(event => event.id === point.request_id).payload.request_body;
        assert.deepEqual(await copy(), raw);
      }
      await page.locator('.cx-scope [data-context-scope="linked"]').click();
      await page.locator('[data-context-node="json"]').first().click();
      await page.locator('[data-json-tree-action="expand"]').click();
      await page.waitForFunction(() => document.querySelectorAll('.cx-json-tree .jt-node:not([open])').length === 0);
      assert.ok(await page.locator('.cx-json-tree .jt-node').count() > 100);
      const snapshot = await copy();
      assert.equal(hash(snapshot.context.input), audit.requests.at(-1).context_sha256);
      await page.locator('[data-json-tree-action="collapse"]').click();
      assert.equal(await page.locator('.cx-json-tree .jt-node[open]').count(), 0);
      await page.locator('[data-json-tree-action="level"]').click();
      await page.locator('[data-json-tree-action="level"]').click();
      await page.locator('[data-json-mode="source"]').click();
      assert.deepEqual(JSON.parse(await page.locator('.cx-full-json').textContent()), snapshot);
      await page.locator('[data-json-mode="tree"]').click();
      await page.locator('.cx-reader').evaluate(el => { el.scrollTop = 0; });
      const visibleTree = await page.evaluate(() => {
        const reader = document.querySelector('.cx-reader').getBoundingClientRect();
        const tree = document.querySelector('.cx-json-tree').getBoundingClientRect();
        return Math.min(reader.bottom, tree.bottom) - Math.max(reader.top, tree.top);
      });
      if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/usage-scope-private.png` });
      assert.ok(visibleTree >= 50, `Actual capture, including its persistent warning, leaves JSON visible on a short desktop: ${visibleTree}px`);
      if (process.env.UI_SCREENSHOT_DIR) {
        for (const scheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme: scheme });
          await page.waitForFunction(value => document.body.dataset.inputTheme === value, scheme);
          await page.screenshot({ path: `${process.env.UI_SCREENSHOT_DIR}/pdf-context-${scheme}.png` });
        }
      }
      // Repeat with the compact wire projection and the default conversation
      // scope. All-captures mode alone cannot catch a broken ownership filter.
      const calls = audit.requests.map(point => capture.events.find(event => event.id === point.request_id));
      const thread = calls.at(-1).payload.request_body.client_metadata.thread_id;
      const turns = Array.from(new Set(calls.map(event => event.runId)), run_id => ({ run_id, user: 'fixture' }));
      // Seed after beforeunload persists the previous test's active session.
      await page.addInitScript(({ cwd, thread, turns }) => {
        if (sessionStorage.getItem('audit-seeded')) return;
        sessionStorage.setItem('audit-seeded', '1');
        localStorage.setItem('codex-viewer:thread-memory:v2', JSON.stringify({
          workspaces: { [cwd]: { conversation: { native_thread_id: thread, turns } } }
        }));
      }, { cwd, thread, turns });
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#workspaceGuard').dataset.state === 'ready');
      assert.equal(await page.locator('.conversation-turn').count(), turns.length);
      await deliver({ type: 'snapshot', runId: calls.at(-1).runId, status: { state: 'exited', cwd }, events: capture.events.map(projectEvent) });
      await page.locator('#contextWindow > summary').click();
      await page.locator('.context-usage-tokens[data-count]').first().waitFor({ timeout: 6000 });
      const values = await page.locator('.context-usage-tokens').evaluateAll(rows => rows.map(el => Number(el.dataset.count)));
      assert.equal(values.length, 5);
      assert.ok(values.every(value => value > 0));
      await page.keyboard.press('Escape');
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.equal(await page.locator('#traceSessionScope').inputValue(), 'conversation');
      assert.equal(await page.locator('.cx-call[aria-pressed="true"]').getAttribute('data-context-request'), calls.at(-1).id);
      assert.equal(hash((await copy()).context.input), audit.requests.at(-1).context_sha256);
      suite.diagnostic('Scoped WebSocket replay: ' + calls.length + ' generations; five token categories, last input hash verified.');
      assert.deepEqual(errors, []);
    });
    await suite.test('inspector scope never overrides the native final answer, even when run numbers are reused', async () => {
      await page.setViewportSize({ width: 1360, height: 960 });
      await page.locator('.app-tab[data-app-tab="input"]').click();
      await page.locator('#newSession').click();
      await page.evaluate(() => { window.nextRun = 91; window.resumeEvents = []; });
      await page.locator('#task').fill('Check the final message');
      await page.locator('#runTask').click();
      await page.waitForFunction(() => document.querySelector('.pending [data-tool-activity-run="91"]'));
      const submission_id = await page.evaluate(() => window.sent.findLast(entry => entry.type === 'start').submission_id);
      const start = { id:'start-91', type:'session.request', runId:91, category:'request', payload:{submission_id} };
      const request = { ...req('active-91', [{role:'user',content:'Question'}], {model:'actual-model'}), runId:91 };
      await emit(start);
      await emit({...req('setup-91', [], {model:'setup-model',generate:false}),runId:91});
      await emit(request);
      await page.waitForFunction(() => document.querySelector('.role-pending .model-label-text')?.textContent === 'actual-model', null, {timeout:3000});
      await emit({id:'tool-91',runId:91,type:'item.completed',category:'tool',
        item:{type:'command_execution',id:'tool',command:'echo check',aggregated_output:'check',status:'completed'}});
      for (const [part, value] of ['Working ', 'on it', 'Working on it'].entries()) {
        await emit({id:'part-'+part,runId:91,type:'model.response.message',category:'response',payload:{
          item_id:'comment',content_index:part,text:value,output_source:part===2?'output_item.done':'output_text.done'
        }});
      }
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      await page.locator('#traceSessionScope').selectOption('all');
      await page.locator('[data-view-tab="request"]').click();
      await page.locator('.cx-call[data-context-request="active-91"]').waitFor();
      for (const tab of ['overview','request','response','protocol','json','context']) {
        await page.locator('.inspector-navigation > summary').click();
        await page.locator('.detail-tab[data-detail-tab="' + tab + '"]').click();
        assert.equal(await page.locator('[data-detail-pane="' + tab + '"]').first().isVisible(), true);
        if (tab === 'response') {
          assert.equal(await page.locator('.response-final-block .round-stage-body').textContent(), 'Working on it');
        }
        if (tab === 'protocol') {
          const buttons = page.locator('#protocolFlow [data-detail-key]');
          assert.equal(await buttons.count(), 5);
          assert.equal(await page.locator('#protocolFlow .protocol-step-label').first().textContent(),'setup request');
          for (const [i,title] of ['request detail','request detail','tool call detail','tool response','response detail'].entries()) {
            await buttons.nth(i).click();
            await page.locator('#jsonModal').waitFor({timeout:3000});
            assert.ok((await page.locator('#jsonModalTitle').textContent()).startsWith(title));
            await page.locator('#jsonModalClose').click();
          }
        }
      }
      await emit({id:'final-91',type:'item.completed',runId:91,category:'response',item:{type:'agent_message',phase:'final_answer',text:'Actual final answer'}});
      await deliver({type:'status',runId:91,status:{state:'exited',exitCode:0,cwd}});
      await page.locator('.app-tab[data-app-tab="input"]').click();
      assert.equal(await page.locator('.role-assistant .conversation-bubble-text').innerText(),'Actual final answer');
      assert.equal(await page.locator('.role-assistant .model-label-text').textContent(),'actual-model');
      const other = [
        {...start, payload:{submission_id:'different'}},
        {...request, id:'unrelated-91'},
        {id:'failure-91', type:'session.failed', category:'error',runId:91,summary:'Other task failed',payload:{message:'null'}}
      ];
      await deliver({type:'snapshot',runId:91,status:{state:'failed',exitCode:1,cwd},events:other});
      assert.equal(await page.locator('.conversation-failure').count(),0);
      assert.equal(await page.locator('#runAlert').isHidden(),true);
      await page.locator('.app-tab[data-app-tab="visualization"]').click();
      assert.equal(await page.locator('#runAlertMessage').textContent(),'Other task failed');
      await page.locator('#traceSessionScope').selectOption('conversation');
      assert.equal(await page.locator('.cx-call').count(),0);
      assert.deepEqual(errors,[]);
    });
  } finally { await context.close(); await browser.close(); }
});
