import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createI18n, translate, normalizeLocale, messages, STORAGE_KEY } from '../public/i18n.js';

test('locale preference persists and a new instance restores it', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  const first = createI18n({ storage });
  assert.equal(first.getLocale(), 'zh-CN');
  first.setLocale('en-US');
  assert.equal(values.get(STORAGE_KEY), 'en');
  const second = createI18n({ storage });
  assert.equal(second.getLocale(), 'en');
  assert.equal(second.t('composer.send'), 'Send');
  second.setLocale('zh-Hans');
  assert.equal(createI18n({ storage }).t('composer.send'), '发送');
});

test('invalid preferences and unavailable storage do not break switching', () => {
  const storage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('quota'); } };
  const i18n = createI18n({ storage });
  assert.equal(i18n.setLocale('en'), 'en');
  assert.equal(i18n.setLocale('unsupported'), 'en');
  assert.equal(createI18n({ storage: { getItem: () => 'invalid' } }).getLocale(), 'zh-CN');
  assert.equal(normalizeLocale('EN-gb'), 'en');
  assert.equal(normalizeLocale('zh-TW'), 'zh-CN');
  assert.equal(normalizeLocale(null), null);
});

test('interpolation preserves captured values verbatim and fallback is predictable', () => {
  assert.equal(translate('attachment.removeNamed', { name: '发送/{count}/<x>.pdf' }, 'en'), 'Remove 发送/{count}/<x>.pdf');
  assert.equal(translate('session.turns', { count: 3 }, 'en'), '3 turns');
  assert.equal(translate('session.turns', {}, 'en'), '{count} turns');
  assert.equal(translate('missing', { name: '发送' }, 'en', 'Literal {name}'), 'Literal 发送');
  assert.equal(translate('__proto__', {}, 'en'), '__proto__');
  messages['test.englishOnly'] = ['English fallback'];
  try { assert.equal(translate('test.englishOnly', {}, 'zh-CN'), 'English fallback'); }
  finally { delete messages['test.englishOnly']; }
});

test('every static marker has translations in both languages and scripts load in order', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const match of html.matchAll(/data-i18n(?:-title|-placeholder|-aria-label)?="([^"]+)"/g)) {
    assert.ok(messages[match[1]]?.[0], match[1]);
    assert.ok(messages[match[1]]?.[1], match[1]);
  }
  assert.ok(html.indexOf('src="/i18n.js"') < html.indexOf('src="/app.js"'));
  assert.match(html, /id="languageToggle"[^>]*type="button"/);
});

// Optional real-DOM suite, without adding a production or test dependency:
// I18N_PLAYWRIGHT_PATH=/absolute/path/to/playwright/index.mjs node --test test/i18n.test.js
const browserModule = process.env.I18N_PLAYWRIGHT_PATH;
test('isolated browser: persistence, rerenders, content isolation and mobile layout', { skip: !browserModule }, async (suite) => {
  const { chromium } = await import(pathToFileURL(browserModule).href);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://i18n.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/app.js' || path.startsWith('/vendor/')) return route.fulfill({ body: '', contentType: path.endsWith('.js') ? 'text/javascript' : 'text/css' });
    const allowed = ['/', '/index.html', '/i18n.js', '/styles.css', '/workbench.css', '/context-workbench.css', '/i18n.css', '/assets/codex-light.png', '/assets/codex-dark.png'];
    if (!allowed.includes(path)) return route.abort();
    const file = path === '/' ? '/index.html' : path;
    const body = await readFile(new URL(`../public${file}`, import.meta.url));
    return route.fulfill({ body, contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/html' });
  });
  try {
    await page.goto('http://i18n.test/');
    await page.waitForFunction(() => document.querySelector('#runTask').textContent === '发送');
    await suite.test('toggle, persisted reload and document language', async () => {
      await page.click('#languageToggle');
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.equal(await page.locator('#runTask').textContent(), 'Send');
      assert.equal(await page.locator('#newSession').textContent(), 'New chat');
      assert.equal(await page.locator('#languageToggle').getAttribute('aria-label'), 'Switch to Chinese');
      await page.reload();
      await page.waitForFunction(() => document.documentElement.lang === 'en');
      assert.equal(await page.evaluate(() => localStorage.getItem('codex-viewer.locale')), 'en');
    });

    await suite.test('observer restores send/stop, theme, status and warning after rerenders', async () => {
      await page.evaluate(() => {
        document.querySelector('#runTask').innerHTML = '<span class="composer-stop-icon" aria-hidden="true"></span><span>停止</span>';
        document.querySelector('#runTask').title = '停止生成，保留已收到的内容';
        document.querySelector('#inputThemeToggle').textContent = '主题：浅色';
        document.querySelector('#nativeSessionNotice').textContent = '旧版记录仅供查看，没有原生会话 ID。请新建对话；这些历史不会注入模型请求。';
        document.querySelector('#sessionTurnCount').textContent = '9 轮';
        document.querySelector('#stateBadge').textContent = 'state: running';
      });
      await page.waitForFunction(() => document.querySelector('#runTask').textContent === 'Stop');
      assert.equal(await page.locator('#runTask .composer-stop-icon').count(), 1);
      assert.equal(await page.locator('#inputThemeToggle').textContent(), 'Theme: Light');
      assert.equal(await page.locator('#sessionTurnCount').textContent(), '9 turns');
      assert.match(await page.locator('#nativeSessionNotice').textContent(), /read-only/);
      await page.click('#languageToggle');
      assert.equal(await page.locator('#runTask').textContent(), '停止');
      await page.click('#languageToggle');
      assert.equal(await page.locator('#runTask').textContent(), 'Stop');
    });

    await suite.test('captured content identical to UI strings is never translated', async () => {
      const baseline = await page.evaluate(async () => {
        document.querySelector('#task').value = '发送';
        document.querySelector('#conversationThread').innerHTML = '<div class="conversation-bubble-text" data-i18n="composer.send">发送</div><ul class="conversation-attachments"><li>发送</li></ul><details class="conversation-tools"><summary><span class="tool-ui-label">工具执行</span></summary><span class="tool-ui-status" data-status="completed">已完成</span><code>发送</code><pre class="tool-raw-output">{"result":"发送","args":"停止"}</pre></details>';
        document.querySelector('#eventDetail').textContent = '{"prompt":"发送","result":"停止"}';
        document.querySelector('#eventMessages').textContent = '发送';
        document.querySelector('#projectName').textContent = '发送';
        document.querySelector('#sessionNavTitle').textContent = '发送';
        document.querySelector('#attachmentList').innerHTML = '<article class="attachment-chip" data-status="ready"><div class="attachment-body"><div class="attachment-title" title="发送">发送</div><div class="attachment-meta" title="/发送/停止.pdf">PDF · 2 KB · 已添加到当前输入</div><details class="attachment-location"><summary>本地路径与读取方式</summary><p>/发送/停止.pdf\n发送</p></details></div><button class="attachment-remove" aria-label="移除 发送">移除</button></article><article class="attachment-chip" data-status="error"><div class="attachment-body"><div class="attachment-meta">文件 · 2 KB · 发送</div></div></article>';
        const feedback = document.createElement('p');
        feedback.id = 'composerFeedbackMessage'; feedback.textContent = '发送';
        document.body.append(feedback);
        const raw = ['#task', '.conversation-bubble-text', '.conversation-attachments', '.tool-raw-output', '.conversation-tools code', '#eventDetail', '#eventMessages', '#projectName', '#sessionNavTitle', '.attachment-title', '.attachment-location > p', '.attachment-chip[data-status="error"] .attachment-meta', '#composerFeedbackMessage'];
        window.rawSnapshot = () => raw.map((selector) => { const el = document.querySelector(selector); return [selector, el.value ?? el.innerHTML, el.title]; });
        const before = window.rawSnapshot();
        (await import('/i18n.js')).refresh();
        return before;
      });
      assert.equal(await page.locator('.attachment-remove').textContent(), 'Remove');
      assert.equal(await page.locator('.attachment-remove').getAttribute('aria-label'), 'Remove 发送');
      assert.equal(await page.locator('.attachment-chip[data-status="ready"] .attachment-meta').textContent(), 'PDF · 2 KB · Added to current input');
      assert.equal(await page.locator('.tool-ui-label').textContent(), 'Tool execution');
      assert.equal(await page.locator('.tool-ui-status').textContent(), 'Completed');
      for (let i = 0; i < 4; i++) {
        await page.click('#languageToggle');
        assert.deepEqual(await page.evaluate(() => window.rawSnapshot()), baseline);
      }
    });

    await suite.test('late UI mount refresh, context meter and explicit markers', async () => {
      await page.evaluate(() => {
        const root = document.createElement('div');
        root.innerHTML = '<button id="composerRecovery">保留旧记录，新建并发送</button><button id="downloadLegacyArchive">导出旧对话备份</button><details id="contextWindow"><summary aria-label="上下文窗口"><span class="context-window-label">上下文</span></summary><p id="contextWindowSource">尚未获得上下文用量；不按字符数推测。</p><small id="contextWindowModel">发送</small></details><span id="interpolated" data-i18n="session.turns" data-i18n-params=\'{"count":4}\'></span>';
        document.body.append(root);
        document.dispatchEvent(new CustomEvent('codex-viewer:i18n-refresh', { detail: { root } }));
      });
      assert.equal(await page.locator('#composerRecovery').textContent(), 'Keep old chat, start new and send');
      assert.equal(await page.locator('#downloadLegacyArchive').textContent(), 'Export old chat backup');
      assert.equal(await page.locator('.context-window-label').textContent(), 'Context');
      assert.equal(await page.locator('#contextWindowModel').textContent(), '发送');
      assert.equal(await page.locator('#interpolated').textContent(), '4 turns');
      await page.evaluate(() => document.querySelector('#contextWindowSource').textContent = 'Codex 原生最近上下文用量，不是会话累计消耗。');
      await page.waitForFunction(() => document.querySelector('#contextWindowSource').textContent.startsWith('Latest native'));
    });

    await suite.test('cross-tab preference and mobile header', async () => {
      await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'codex-viewer.locale', newValue: 'zh-CN' })));
      assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
      await page.click('#languageToggle');
      for (const width of [375, 760, 1280]) {
        await page.setViewportSize({ width, height: 850 });
        const rect = await page.locator('#languageToggle').boundingBox();
        assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= width, `toggle fits ${width}px`);
        const nav = await page.locator('.workspace-nav').evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
        assert.ok(nav.scroll <= nav.width + 1, `header fits ${width}px`);
      }
      assert.deepEqual(errors, []);
    });
  } finally { await context.close(); await browser.close(); }
});
