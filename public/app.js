import { Terminal } from '/vendor/xterm/lib/xterm.mjs';
import { FitAddon } from '/vendor/xterm-addon-fit/lib/addon-fit.mjs';

const els = {
  appTabs: Array.from(document.querySelectorAll('.app-tab')),
  appPanes: Array.from(document.querySelectorAll('.app-pane')),
  viewerTabs: Array.from(document.querySelectorAll('.viewer-tab')),
  viewerPanes: Array.from(document.querySelectorAll('.viewer-pane')),
  inputWorkspace: document.querySelector('#inputWorkspace'),
  inputThemeToggle: document.querySelector('#inputThemeToggle'),
  threadsToggle: document.querySelector('#threadsToggle'),
  threadList: document.querySelector('#threadList'),
  workspaceTree: document.querySelector('#workspaceTree'),
  workspaceTreeRefresh: document.querySelector('#workspaceTreeRefresh'),
  workdir: document.querySelector('#workdir'),
  command: document.querySelector('#command'),
  task: document.querySelector('#task'),
  model: document.querySelector('#model'),
  modelField: document.querySelector('.model-field'),
  modelPickerTrigger: document.querySelector('#modelPickerTrigger'),
  modelPickerValue: document.querySelector('#modelPickerValue'),
  modelPickerMenu: document.querySelector('#modelPickerMenu'),
  modelPickerItems: Array.from(document.querySelectorAll('.model-picker-item')),
  runTask: document.querySelector('#runTask'),
  newSession: document.querySelector('#newSession'),
  start: document.querySelector('#start'),
  stop: document.querySelector('#stop'),
  clearEvents: document.querySelector('#clearEvents'),
  pickAttachments: document.querySelector('#pickAttachments'),
  pickImages: document.querySelector('#pickImages'),
  pickFiles: document.querySelector('#pickFiles'),
  attachmentInput: document.querySelector('#attachmentInput'),
  imageInput: document.querySelector('#imageInput'),
  fileInput: document.querySelector('#fileInput'),
  attachmentList: document.querySelector('#attachmentList'),
  composerHint: document.querySelector('#composerHint'),
  conversationStatus: document.querySelector('#conversationStatus'),
  conversationThread: document.querySelector('#conversationThread'),
  slashHints: document.querySelector('#slashHints'),
  workspaceGuard: document.querySelector('#workspaceGuard'),
  workspaceGuardBadge: document.querySelector('#workspaceGuardBadge'),
  workspaceGuardTitle: document.querySelector('#workspaceGuardTitle'),
  workspaceGuardText: document.querySelector('#workspaceGuardText'),
  workspaceGuardPath: document.querySelector('#workspaceGuardPath'),
  mirrorWorkspace: document.querySelector('#mirrorWorkspace'),
  recheckWorkspace: document.querySelector('#recheckWorkspace'),
  socketBadge: document.querySelector('#socketBadge'),
  stateBadge: document.querySelector('#stateBadge'),
  transportBadge: document.querySelector('#transportBadge'),
  proxyBadge: document.querySelector('#proxyBadge'),
  proxyText: document.querySelector('#proxyText'),
  note: document.querySelector('#note'),
  eventList: document.querySelector('#eventList'),
  eventHero: document.querySelector('#eventHero'),
  eventHighlights: document.querySelector('#eventHighlights'),
  eventFacts: document.querySelector('#eventFacts'),
  requestOverview: document.querySelector('#requestOverview'),
  responseFlow: document.querySelector('#responseFlow'),
  protocolFlow: document.querySelector('#protocolFlow'),
  eventMessages: document.querySelector('#eventMessages'),
  eventHeaders: document.querySelector('#eventHeaders'),
  eventPayload: document.querySelector('#eventPayload'),
  eventDetail: document.querySelector('#eventDetail'),
  detailTabs: Array.from(document.querySelectorAll('.detail-tab')),
  detailPanes: Array.from(document.querySelectorAll('.inspect-pane')),
  status: document.querySelector('#status'),
  jsonModal: document.querySelector('#jsonModal'),
  jsonModalBackdrop: document.querySelector('#jsonModalBackdrop'),
  jsonModalTitle: document.querySelector('#jsonModalTitle'),
  jsonModalMeta: document.querySelector('#jsonModalMeta'),
  jsonModalScroll: document.querySelector('#jsonModalScroll'),
  jsonModalBody: document.querySelector('#jsonModalBody'),
  jsonModalClose: document.querySelector('#jsonModalClose'),
  jsonModalScrollTop: document.querySelector('#jsonModalScrollTop'),
  jsonModalViewJson: document.querySelector('#jsonModalViewJson'),
  jsonModalCopyJson: document.querySelector('#jsonModalCopyJson'),
  jsonModalDownloadJson: document.querySelector('#jsonModalDownloadJson'),
  jsonModalScrollBottom: document.querySelector('#jsonModalScrollBottom'),
  jsonModalExpand: document.querySelector('#jsonModalExpand'),
  jsonModalCollapse: document.querySelector('#jsonModalCollapse'),
  jsonModalScrollTopValue: document.querySelector('#jsonModalScrollTopValue'),
  jsonModalClientHeightValue: document.querySelector('#jsonModalClientHeightValue'),
  jsonModalScrollHeightValue: document.querySelector('#jsonModalScrollHeightValue'),
  jsonModalScrollPercentValue: document.querySelector('#jsonModalScrollPercentValue'),
  terminal: document.querySelector('#terminal'),
  statEvents: document.querySelector('#statEvents'),
  statRequests: document.querySelector('#statRequests'),
  statResponses: document.querySelector('#statResponses'),
  statTools: document.querySelector('#statTools'),
  statErrors: document.querySelector('#statErrors'),
  statNetwork: document.querySelector('#statNetwork'),
  statInputTokens: document.querySelector('#statInputTokens'),
  statCachedTokens: document.querySelector('#statCachedTokens'),
  statOutputTokens: document.querySelector('#statOutputTokens')
};

const ZERO_STATS = {
  event_count: 0,
  request_count: 0,
  response_count: 0,
  tool_call_count: 0,
  error_count: 0,
  network_count: 0,
  network_request_count: 0,
  network_response_count: 0,
  network_ws_count: 0,
  input_tokens: 0,
  cached_input_tokens: 0,
  output_tokens: 0
};

const THREAD_STORAGE_KEY = 'codex-viewer:thread-memory:v1';
const INPUT_THEME_STORAGE_KEY = 'codex-viewer:input-theme:v1';
const THREAD_PANEL_COLLAPSED_STORAGE_KEY = 'codex-viewer:threads-collapsed:v1';
const DEFAULT_WORKSPACE_STORAGE_KEY = '__default__';
const MODEL_OPTIONS = [
  { value: 'gpt-5.4', label: 'GPT-5.4' },
  { value: 'gpt-5.4-mini', label: 'GPT-5.4-Mini' },
  { value: 'gpt-5.3-codex', label: 'GPT-5.3-Codex' },
  { value: 'gpt-5.2', label: 'GPT-5.2' }
];

function createEmptyConversationState() {
  return {
    turns: [],
    compacted_summary: '',
    compacted_turn_count: 0,
    pendingTurn: null
  };
}

const state = {
  ws: null,
  wsSeq: 0,
  wsPingTimer: null,
  wsPongTimer: null,
  terminal: null,
  fitAddon: null,
  reconnectTimer: null,
  manualClose: false,
  events: [],
  selectedEventId: null,
  filter: 'all',
  stats: { ...ZERO_STATS },
  workspace: null,
  activeRunId: 0,
  workspaceCheckTimer: null,
  mirrorPending: false,
  autoMirrorAttemptedCwds: new Set(),
  modal: null,
  flowDetailLookup: new Map(),
  timelineGroupsOpen: {},
  attachments: [],
  attachmentSeq: 0,
  uploadPending: false,
  systemDefaults: null,
  modelTouched: false,
  conversationWorkspaceKey: '',
  conversation: createEmptyConversationState(),
  threadsCollapsed: true,
  workspaceTreeRoot: '',
  workspaceTreeEntries: new Map(),
  workspaceTreeLoaded: new Set(),
  workspaceTreeExpanded: new Set(),
  workspaceTreeLoading: new Set(),
  workspaceTreeSelected: '',
  inputTheme: 'dark',
  modelPickerOpen: false,
  appTab: 'input',
  viewerTab: 'request',
  detailTab: 'overview'
};

const SLASH_COMMANDS = [
  {
    command: '/compact',
    description: 'Run a real model compaction pass over earlier turns. Use /compact 3 to keep 3 recent turns uncompressed.'
  },
  {
    command: '/clear',
    description: 'Reset the local multi-turn thread memory without clearing the timeline.'
  },
  {
    command: '/reset',
    description: 'Alias of /clear. Reset the persisted local thread memory for the current workspace.'
  },
  {
    command: '/model',
    description: 'Inspect or switch the current model. Example: /model gpt-5.4 or /model default.'
  },
  {
    command: '/status',
    description: 'Show the current workspace thread, model, socket, and runner status summary.'
  },
  {
    command: '/help',
    description: 'Show supported slash commands in the composer.'
  }
];

const KNOWN_COMMANDS = new Set([
  'bash',
  'bun',
  'cargo',
  'cat',
  'codex',
  'curl',
  'deno',
  'docker',
  'echo',
  'find',
  'git',
  'go',
  'gradle',
  'java',
  'javac',
  'ls',
  'make',
  'mvn',
  'node',
  'npm',
  'npx',
  'open',
  'pnpm',
  'python',
  'python3',
  'rg',
  'sed',
  'sh',
  'uv',
  'yarn',
  'zsh'
]);

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const SHELL_META_RE = /[|&;<>()$`]/;
const ENGLISH_TASK_RE =
  /^(please\s+)?(write|create|implement|build|generate|explain|fix|refactor|optimize|design)\b/i;

function formatNumber(value) {
  return Number(value || 0).toLocaleString();
}

function formatBytes(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size < 0) {
    return '-';
  }
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageAttachment(type, name = '') {
  if (typeof type === 'string' && type.startsWith('image/')) {
    return true;
  }
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(String(name || ''));
}

function truncateText(value, limit = 160) {
  const text = String(value || '');
  if (text.length <= limit) {
    return text;
  }
  return `${text.slice(0, limit)}...`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeMarkdownHref(url) {
  const text = String(url || '').trim();
  if (!text) {
    return '';
  }
  if (text.startsWith('/')) {
    return text;
  }
  if (/^https?:\/\//i.test(text)) {
    return text;
  }
  return '';
}

function renderInlineMarkdown(text) {
  const source = String(text || '');
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\n]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let html = '';
  let cursor = 0;
  let match = pattern.exec(source);

  while (match) {
    html += escapeHtml(source.slice(cursor, match.index));
    if (match[1]) {
      html += `<code>${escapeHtml(match[1])}</code>`;
    } else if (match[2]) {
      html += `<strong>${escapeHtml(match[2])}</strong>`;
    } else if (match[3]) {
      html += `<em>${escapeHtml(match[3])}</em>`;
    } else if (match[4] && match[5]) {
      const href = sanitizeMarkdownHref(match[5]);
      if (href) {
        html += `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">${escapeHtml(match[4])}</a>`;
      } else {
        html += escapeHtml(match[0]);
      }
    } else {
      html += escapeHtml(match[0]);
    }
    cursor = match.index + match[0].length;
    match = pattern.exec(source);
  }

  html += escapeHtml(source.slice(cursor));
  return html.replace(/\n/g, '<br>');
}

function renderMarkdownHtml(markdown) {
  const source = String(markdown || '').replace(/\r\n/g, '\n');
  if (!source.trim()) {
    return '';
  }

  const lines = source.split('\n');
  const out = [];
  const paragraph = [];
  let listType = '';
  let listItems = [];

  const flushParagraph = () => {
    if (!paragraph.length) {
      return;
    }
    out.push(`<p>${renderInlineMarkdown(paragraph.join('\n'))}</p>`);
    paragraph.length = 0;
  };

  const flushList = () => {
    if (!listType || !listItems.length) {
      listType = '';
      listItems = [];
      return;
    }
    out.push(
      `<${listType}>${listItems.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</${listType}>`
    );
    listType = '';
    listItems = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();

    const fence = trimmed.match(/^```([A-Za-z0-9_-]+)?\s*$/);
    if (fence) {
      flushParagraph();
      flushList();
      const lang = fence[1] ? String(fence[1]) : '';
      const codeLines = [];
      let cursor = index + 1;
      while (cursor < lines.length && !lines[cursor].trim().startsWith('```')) {
        codeLines.push(lines[cursor]);
        cursor += 1;
      }
      out.push(
        `<pre class="md-code"><code${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}>${escapeHtml(codeLines.join('\n'))}</code></pre>`
      );
      index = cursor < lines.length ? cursor : lines.length;
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = Math.min(6, heading[1].length);
      out.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    if (ul) {
      flushParagraph();
      if (listType && listType !== 'ul') {
        flushList();
      }
      listType = 'ul';
      listItems.push(ul[1]);
      continue;
    }

    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) {
      flushParagraph();
      if (listType && listType !== 'ol') {
        flushList();
      }
      listType = 'ol';
      listItems.push(ol[1]);
      continue;
    }

    if (listType) {
      flushList();
    }
    paragraph.push(line);
  }

  flushParagraph();
  flushList();

  return out.join('');
}

function safeJsonString(value, fallback = '') {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return fallback;
  }
}

function attachmentKindLabel(attachment) {
  return attachment?.kind === 'image' ? 'image' : 'file';
}

function attachmentMetaLine(attachment) {
  const meta = [attachmentKindLabel(attachment)];
  if (attachment?.mime_type || attachment?.type) {
    meta.push(String(attachment.mime_type || attachment.type));
  }
  if (Number.isFinite(attachment?.size)) {
    meta.push(formatBytes(attachment.size));
  }
  return meta.join(' · ');
}

function attachmentSummary(attachment) {
  const path = String(attachment?.path || '').trim();
  return path || String(attachment?.name || attachment?.original_name || 'attachment');
}

function isToolLikeItemType(value) {
  const type = String(value || '').trim();
  if (!type) {
    return false;
  }

  if (type === 'agent_message' || type === 'message' || type === 'reasoning') {
    return false;
  }

  if (
    type === 'command_execution' ||
    type === 'web_search' ||
    type === 'web_search_call' ||
    type === 'file_search_call' ||
    type === 'function_call' ||
    type === 'computer_call' ||
    type === 'tool_call' ||
    type === 'mcp_call' ||
    type === 'mcp_tool_call'
  ) {
    return true;
  }

  return /(?:^|_)(tool|search|call)(?:_|$)/.test(type);
}

function isStructuredValue(value) {
  return value != null && typeof value === 'object';
}

function maybeParseJsonText(value) {
  const text = String(value || '').trim();
  if (!text || (text[0] !== '{' && text[0] !== '[')) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function describeStructuredValue(value) {
  if (Array.isArray(value)) {
    return value.length === 0 ? 'array[0]' : `array[${value.length}]`;
  }
  if (value && typeof value === 'object') {
    const size = Object.keys(value).length;
    return size === 0 ? 'object{0}' : `object{${size}}`;
  }
  return typeof value;
}

function primitiveClass(value) {
  if (value === null) {
    return 'null';
  }
  return typeof value;
}

function primitiveText(value) {
  if (typeof value === 'string') {
    return value;
  }
  if (value === null) {
    return 'null';
  }
  return String(value);
}

function summarizePreview(value) {
  if (value == null) {
    return 'No data.';
  }

  if (typeof value === 'string') {
    const parsed = maybeParseJsonText(value);
    if (parsed != null) {
      return summarizePreview(parsed);
    }
    return truncateText(value.replace(/\s+/g, ' ').trim(), 180) || '(empty string)';
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return 'Empty array';
    }
    const first = value[0];
    return `Array with ${value.length} item(s)${isStructuredValue(first) ? `, first: ${describeStructuredValue(first)}` : ''}`;
  }

  if (typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      return 'Empty object';
    }
    return truncateText(`Keys: ${keys.slice(0, 8).join(', ')}${keys.length > 8 ? ', ...' : ''}`, 180);
  }

  return String(value);
}

function shortUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return `${url.hostname}${url.pathname}${url.search || ''}`;
  } catch {
    return String(value || '-');
  }
}

function prettyType(value) {
  return String(value || 'event')
    .replaceAll('.', ' ')
    .replaceAll('_', ' ');
}

function stripOuterQuotes(text) {
  const value = String(text || '').trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function firstToken(text) {
  const value = String(text || '').trim();
  if (!value) {
    return '';
  }
  const [token = ''] = value.split(/\s+/, 1);
  return stripOuterQuotes(token);
}

function looksLikeShellCommand(text) {
  const value = String(text || '').trim();
  if (!value) {
    return false;
  }

  if (SHELL_META_RE.test(value)) {
    return true;
  }

  const token = firstToken(value);
  if (!token) {
    return false;
  }

  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
    return true;
  }

  if (token.startsWith('/') || token.startsWith('./') || token.startsWith('../') || token.startsWith('~/')) {
    return true;
  }

  if (token.includes('/')) {
    return true;
  }

  return KNOWN_COMMANDS.has(token);
}

function looksLikePromptInput(text) {
  const value = String(text || '').trim();
  if (!value) {
    return false;
  }

  if (looksLikeShellCommand(value)) {
    return false;
  }

  if (CJK_RE.test(value)) {
    return true;
  }

  return ENGLISH_TASK_RE.test(value);
}

function storageAvailable() {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function normalizeWorkspaceKey(value) {
  let key = String(value || '').trim();
  if (!key) {
    return '';
  }

  key = key.replaceAll('\\', '/');
  key = key.replace(/\/{2,}/g, '/');

  if (key.startsWith('/private/var/')) {
    key = key.slice('/private'.length);
  }

  if (key.length > 1) {
    key = key.replace(/\/+$/g, '');
  }

  return key;
}

function currentWorkspaceStorageKey(cwd = currentWorkdir()) {
  const key = normalizeWorkspaceKey(cwd);
  return key || DEFAULT_WORKSPACE_STORAGE_KEY;
}

function readThreadStore() {
  if (!storageAvailable()) {
    return { workspaces: {} };
  }

  try {
    const raw = window.localStorage.getItem(THREAD_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const workspaces = parsed && typeof parsed === 'object' && parsed.workspaces && typeof parsed.workspaces === 'object'
      ? parsed.workspaces
      : {};
    return { workspaces };
  } catch {
    return { workspaces: {} };
  }
}

function writeThreadStore(store) {
  if (!storageAvailable()) {
    return;
  }

  try {
    window.localStorage.setItem(THREAD_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage failures
  }
}

function resolveWorkspaceStoreKey(store, requestedKey) {
  const normalizedRequested = normalizeWorkspaceKey(requestedKey);
  const fallback = requestedKey || DEFAULT_WORKSPACE_STORAGE_KEY;
  const workspaces = store?.workspaces && typeof store.workspaces === 'object' ? store.workspaces : {};
  if (Object.prototype.hasOwnProperty.call(workspaces, fallback)) {
    return fallback;
  }
  if (!normalizedRequested) {
    return fallback;
  }

  for (const key of Object.keys(workspaces)) {
    if (normalizeWorkspaceKey(key) === normalizedRequested) {
      return key;
    }
  }

  return fallback;
}

function normalizeInputTheme(value) {
  const theme = String(value || '').trim().toLowerCase();
  return theme === 'light' ? 'light' : 'dark';
}

function readInputTheme() {
  if (!storageAvailable()) {
    return 'dark';
  }

  try {
    return normalizeInputTheme(window.localStorage.getItem(INPUT_THEME_STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

function writeInputTheme(theme) {
  if (!storageAvailable()) {
    return;
  }

  try {
    window.localStorage.setItem(INPUT_THEME_STORAGE_KEY, normalizeInputTheme(theme));
  } catch {
    // ignore storage failures
  }
}

function readThreadsCollapsed() {
  // Keep the same default behavior as folder tree:
  // always start in collapsed state after refresh.
  return true;
}

function writeThreadsCollapsed(collapsed) {
  if (!storageAvailable()) {
    return;
  }
  try {
    window.localStorage.setItem(THREAD_PANEL_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // ignore storage failures
  }
}

function setThreadsCollapsed(collapsed) {
  state.threadsCollapsed = Boolean(collapsed);
  if (els.threadsToggle) {
    els.threadsToggle.textContent = state.threadsCollapsed ? 'expand' : 'collapse';
    els.threadsToggle.setAttribute('aria-pressed', state.threadsCollapsed ? 'false' : 'true');
  }
  if (els.threadList) {
    els.threadList.dataset.collapsed = state.threadsCollapsed ? '1' : '0';
  }
  writeThreadsCollapsed(state.threadsCollapsed);
}

function setInputTheme(theme) {
  state.inputTheme = normalizeInputTheme(theme);
  document.body.dataset.inputTheme = state.inputTheme;
  if (els.inputWorkspace) {
    els.inputWorkspace.dataset.inputTheme = state.inputTheme;
  }
  if (els.inputThemeToggle) {
    els.inputThemeToggle.textContent = `theme: ${state.inputTheme}`;
  }
  writeInputTheme(state.inputTheme);
}

function workspaceShortLabel(cwd = currentWorkdir()) {
  const text = String(cwd || '').trim();
  if (!text) {
    return 'current workspace';
  }
  const normalized = text.replaceAll('\\', '/');
  const parts = normalized.split('/').filter(Boolean);
  return parts.at(-1) || normalized;
}

function normalizeModelKey(value) {
  return String(value || '').trim().toLowerCase();
}

function modelDisplayName(value) {
  const normalized = normalizeModelKey(value);
  if (!normalized) {
    return 'System Default';
  }
  const matched = MODEL_OPTIONS.find((entry) => normalizeModelKey(entry.value) === normalized);
  if (matched) {
    return matched.label;
  }
  return String(value || '').trim();
}

function renderModelPickerState() {
  const current = currentModelValue();
  const open = Boolean(state.modelPickerOpen);
  if (els.modelPickerValue) {
    els.modelPickerValue.textContent = modelDisplayName(current);
  }
  if (els.modelField) {
    els.modelField.classList.toggle('is-open', open);
  }
  if (els.modelPickerTrigger) {
    els.modelPickerTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (els.modelPickerMenu) {
    els.modelPickerMenu.hidden = !open;
    els.modelPickerMenu.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  const selectedKey = normalizeModelKey(current);
  for (const button of els.modelPickerItems || []) {
    const value = normalizeModelKey(button?.dataset?.modelOption || '');
    const selected = Boolean(value) && value === selectedKey;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-selected', selected ? 'true' : 'false');
  }
}

function setModelPickerOpen(open) {
  state.modelPickerOpen = Boolean(open);
  renderModelPickerState();
}

function serializeConversationTurn(turn, index = 0) {
  if (!turn || typeof turn !== 'object') {
    return null;
  }
  const user = String(turn.user || '').trim();
  const assistant = String(turn.assistant || '').trim();
  if (!user && !assistant) {
    return null;
  }
  return {
    id: turn.id || `turn-${index + 1}`,
    run_id: Number.isFinite(turn.run_id) ? Number(turn.run_id) : null,
    model: String(turn.model || '').trim(),
    user,
    assistant,
    tools: Array.isArray(turn.tools)
      ? turn.tools
          .map((tool, toolIndex) => {
            if (!tool || typeof tool !== 'object') {
              return null;
            }
            const kind = String(tool.kind || '').trim();
            const status = String(tool.status || '').trim();
            const call = String(tool.call || '').trim();
            const response = String(tool.response || '').trim();
            if (!kind && !call && !response) {
              return null;
            }
            return {
              id: tool.id || `tool-${index + 1}-${toolIndex + 1}`,
              kind,
              status,
              call,
              response
            };
          })
          .filter(Boolean)
      : []
  };
}

function serializeConversationTurns(turns) {
  if (!Array.isArray(turns)) {
    return [];
  }
  return turns
    .map((turn, index) => serializeConversationTurn(turn, index))
    .filter(Boolean);
}

function normalizePendingTurn(pending) {
  if (!pending || typeof pending !== 'object') {
    return null;
  }

  const kind = String(pending.kind || '').trim();
  const user = String(pending.user || '').trim();
  const model = String(pending.model || '').trim();
  const run_id = Number.isFinite(pending.run_id) ? Number(pending.run_id) : null;
  const started_at = String(pending.started_at || '').trim();
  const keep = Number.isFinite(pending.keep) ? Number(pending.keep) : null;
  const olderTurnsCount = Number.isFinite(pending.olderTurnsCount) ? Number(pending.olderTurnsCount) : null;
  const compactedTurnCount = Number.isFinite(pending.compactedTurnCount) ? Number(pending.compactedTurnCount) : null;
  const recentTurns = serializeConversationTurns(pending.recentTurns);

  if (
    !kind &&
    !user &&
    !model &&
    !started_at &&
    run_id == null &&
    keep == null &&
    olderTurnsCount == null &&
    compactedTurnCount == null &&
    !recentTurns.length
  ) {
    return null;
  }

  return {
    kind: kind || undefined,
    user: user || '',
    model: model || '',
    run_id,
    started_at: started_at || undefined,
    keep,
    olderTurnsCount,
    compactedTurnCount,
    recentTurns
  };
}

function hasStoredPendingTurn(pending) {
  return Boolean(
    pending &&
      typeof pending === 'object' &&
      (String(pending.kind || '').trim() ||
        String(pending.user || '').trim() ||
        String(pending.model || '').trim() ||
        Number.isFinite(pending.run_id) ||
        Array.isArray(pending.recentTurns))
  );
}

function serializeConversationState(conversation = state.conversation) {
  return {
    compacted_summary: String(conversation?.compacted_summary || '').trim(),
    compacted_turn_count: Number(conversation?.compacted_turn_count || 0) || 0,
    turns: serializeConversationTurns(conversation?.turns),
    pending_turn: normalizePendingTurn(conversation?.pendingTurn || conversation?.pending_turn || null)
  };
}

function hydrateConversationState(snapshot) {
  const serialized = serializeConversationState(snapshot || {});
  return {
    ...createEmptyConversationState(),
    compacted_summary: serialized.compacted_summary,
    compacted_turn_count: serialized.compacted_turn_count,
    turns: serialized.turns,
    pendingTurn: serialized.pending_turn || null
  };
}

function persistConversationForWorkspace(workspaceKey = state.conversationWorkspaceKey || currentWorkspaceStorageKey(), conversation = state.conversation) {
  const key = currentWorkspaceStorageKey(workspaceKey);
  const serialized = serializeConversationState(conversation);
  const empty =
    !serialized.turns.length &&
    !serialized.compacted_summary &&
    serialized.compacted_turn_count <= 0 &&
    !hasStoredPendingTurn(serialized.pending_turn);
  const store = readThreadStore();
  const existingKey = resolveWorkspaceStoreKey(store, key);
  if (existingKey && existingKey !== key) {
    delete store.workspaces[existingKey];
  }

  if (empty) {
    delete store.workspaces[key];
  } else {
    store.workspaces[key] = {
      conversation: serialized,
      updated_at: new Date().toISOString()
    };
  }

  writeThreadStore(store);
}

function loadConversationForWorkspace(workspaceKey = state.conversationWorkspaceKey || currentWorkspaceStorageKey()) {
  const key = currentWorkspaceStorageKey(workspaceKey);
  const store = readThreadStore();
  const resolvedKey = resolveWorkspaceStoreKey(store, key);
  const snapshot = store.workspaces?.[resolvedKey]?.conversation || store.workspaces?.[resolvedKey] || null;
  return hydrateConversationState(snapshot);
}

function conversationSnapshotScore(snapshot) {
  const normalized = hydrateConversationState(snapshot || {});
  const turns = Array.isArray(normalized.turns) ? normalized.turns.length : 0;
  const compactedTurns = Number(normalized.compacted_turn_count || 0);
  const compactedSummarySize = String(normalized.compacted_summary || '').trim().length;
  const pending = normalized.pendingTurn ? 1 : 0;
  return {
    turns,
    compactedTurns,
    compactedSummarySize,
    pending
  };
}

function shouldPreferCurrentConversation(currentSnapshot, existingSnapshot) {
  const current = conversationSnapshotScore(currentSnapshot);
  const existing = conversationSnapshotScore(existingSnapshot);
  if (current.turns !== existing.turns) {
    return current.turns > existing.turns;
  }
  if (current.compactedTurns !== existing.compactedTurns) {
    return current.compactedTurns > existing.compactedTurns;
  }
  if (current.pending !== existing.pending) {
    return current.pending > existing.pending;
  }
  return current.compactedSummarySize > existing.compactedSummarySize;
}

function switchConversationWorkspace({ cwd = currentWorkdir(), force = false, carryCurrent = false } = {}) {
  const nextKey = currentWorkspaceStorageKey(cwd);
  if (!force && state.conversationWorkspaceKey === nextKey) {
    return;
  }

  if (state.conversationWorkspaceKey) {
    persistConversationForWorkspace(state.conversationWorkspaceKey, state.conversation);
  }

  let nextConversation = loadConversationForWorkspace(nextKey);
  if (carryCurrent) {
    const currentSnapshot = hydrateConversationState(state.conversation);
    const hasCurrent = currentSnapshot.turns.length > 0 || Boolean(currentSnapshot.compacted_summary);
    const hasExisting = nextConversation.turns.length > 0 || Boolean(nextConversation.compacted_summary);
    const preferCurrent = hasCurrent && (!hasExisting || shouldPreferCurrentConversation(currentSnapshot, nextConversation));
    if (preferCurrent) {
      nextConversation = currentSnapshot;
      persistConversationForWorkspace(nextKey, nextConversation);
    }
  }

  state.conversationWorkspaceKey = nextKey;
  state.conversation = {
    ...createEmptyConversationState(),
    ...nextConversation,
    pendingTurn: null
  };
  renderConversationStatus();
}

function hasConversationMemory() {
  return (
    state.conversation.turns.length > 0 ||
    Boolean(String(state.conversation.compacted_summary || '').trim()) ||
    Boolean(state.conversation.pendingTurn)
  );
}

function buildConversationPayload() {
  if (!hasConversationMemory()) {
    return undefined;
  }

  const serialized = serializeConversationState(state.conversation);
  return {
    compacted_summary: serialized.compacted_summary || undefined,
    compacted_turn_count: serialized.compacted_turn_count || 0,
    turns: serialized.turns
  };
}

function conversationTurnPreview(turn) {
  const user = truncateText(turn?.user || '', 160);
  const assistant = truncateText(turn?.assistant || '', 180);
  const tools = Array.isArray(turn?.tools)
    ? turn.tools
        .map((tool, index) => {
          const kind = prettyToolKind(tool?.kind || 'tool');
          const call = truncateText(tool?.call || '', 120);
          const response = truncateText(tool?.response || '', 140);
          const parts = [`tool ${index + 1} ${kind}`];
          if (call) {
            parts.push(`call: ${call}`);
          }
          if (response) {
            parts.push(`response: ${response}`);
          }
          return parts.join('\n');
        })
        .filter(Boolean)
        .join('\n')
    : '';
  if (user && assistant) {
    return [`user: ${user}`, `assistant: ${assistant}`, tools].filter(Boolean).join('\n');
  }
  if (user) {
    return [`user: ${user}`, tools].filter(Boolean).join('\n');
  }
  return assistant ? [`assistant: ${assistant}`, tools].filter(Boolean).join('\n') : tools;
}

function compactConversationLocally({ keep = 0 } = {}) {
  const turns = state.conversation.turns.slice();
  if (!turns.length) {
    setNote('Nothing to compact yet. Current thread has 0 completed turns.');
    return false;
  }
  if (turns.length <= keep) {
    setNote(`Nothing to compact yet. Current thread has ${turns.length} turn(s).`);
    return false;
  }

  const olderTurns = turns.slice(0, Math.max(0, turns.length - keep));
  const recentTurns = keep > 0 ? turns.slice(-keep) : [];
  const compactedBlocks = [];
  const existingSummary = String(state.conversation.compacted_summary || '').trim();
  if (existingSummary) {
    compactedBlocks.push(existingSummary);
  }

  const offset = Number(state.conversation.compacted_turn_count || 0);
  compactedBlocks.push(
    olderTurns
      .map((turn, index) => `Turn ${offset + index + 1}\n${conversationTurnPreview(turn)}`)
      .join('\n\n')
  );

  state.conversation.compacted_summary = compactedBlocks.filter(Boolean).join('\n\n');
  state.conversation.compacted_turn_count = offset + olderTurns.length;
  state.conversation.turns = recentTurns;
  renderConversationStatus();
  setNote(`Compacted ${olderTurns.length} earlier turn(s). Keeping ${recentTurns.length} recent turn(s).`);
  return true;
}

function planConversationCompaction({ keep = 0 } = {}) {
  const turns = state.conversation.turns.slice();
  const normalizedKeep = Number.isFinite(keep) && keep >= 0 ? keep : 0;
  if (!turns.length) {
    return {
      ok: false,
      message: 'Nothing to compact yet. Current thread has 0 completed turns.'
    };
  }
  if (turns.length <= normalizedKeep) {
    return {
      ok: false,
      message: `Nothing to compact yet. Current thread has ${turns.length} turn(s).`
    };
  }

  const olderTurns = turns.slice(0, Math.max(0, turns.length - normalizedKeep));
  const recentTurns = normalizedKeep > 0 ? turns.slice(-normalizedKeep) : [];
  const previousCompactedTurnCount = Number(state.conversation.compacted_turn_count || 0);

  return {
    ok: true,
    keep: normalizedKeep,
    olderTurns,
    recentTurns,
    existingSummary: String(state.conversation.compacted_summary || '').trim(),
    previousCompactedTurnCount,
    compactedTurnCount: previousCompactedTurnCount + olderTurns.length
  };
}

function buildCompactionSourceTurn(turn, index, offset = 0) {
  const label = `Turn ${offset + index + 1}`;
  const user = String(turn?.user || '').trim();
  const assistant = String(turn?.assistant || '').trim();
  const sections = [];
  if (user) {
    sections.push(`${label} user:\n${user}`);
  }
  if (assistant) {
    sections.push(`${label} assistant:\n${assistant}`);
  }
  return sections.join('\n\n').trim();
}

function buildCompactTaskPrompt(plan) {
  const sections = [
    'Compress this Codex conversation context for future coding turns.',
    'Return only the compacted memory summary text. Do not add greetings, commentary, or markdown fences.',
    'Preserve requirements, constraints, decisions, file paths, bugs investigated, pending work, tool outcomes, and unresolved questions that matter for future turns.'
  ];

  if (plan.existingSummary) {
    const countLabel =
      plan.previousCompactedTurnCount > 0 ? `${plan.previousCompactedTurnCount} earlier turn(s)` : 'earlier turns';
    sections.push(`Existing compacted memory covering ${countLabel}:\n${plan.existingSummary}`);
  }

  const olderTurnsText = plan.olderTurns
    .map((turn, index) => buildCompactionSourceTurn(turn, index, plan.previousCompactedTurnCount))
    .filter(Boolean)
    .join('\n\n');
  if (olderTurnsText) {
    sections.push(`Additional conversation turns to compact:\n${olderTurnsText}`);
  }

  if (plan.keep > 0) {
    sections.push(`Do not summarize the most recent ${plan.keep} turn(s); they will remain verbatim outside the compacted memory.`);
  }

  sections.push('Produce a concise but complete working-memory summary for the coding agent.');
  return sections.join('\n\n');
}

function startModelCompaction({ keep = 0 } = {}) {
  const plan = planConversationCompaction({ keep });
  if (!plan.ok) {
    setNote(plan.message, true);
    return false;
  }

  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    setNote('WebSocket not connected', true);
    return false;
  }

  const model = currentModelValue() || undefined;
  const payload = {
    type: 'start',
    task: buildCompactTaskPrompt(plan),
    model,
    cwd: String(els.workdir.value || '').trim() || undefined,
    slash_command: '/compact',
    compact_request: {
      keep: plan.keep,
      older_turn_count: plan.olderTurns.length,
      previous_compacted_turn_count: plan.previousCompactedTurnCount,
      target_compacted_turn_count: plan.compactedTurnCount
    }
  };

  if (!send(payload)) {
    setNote('WebSocket not connected', true);
    return false;
  }

  state.conversation.pendingTurn = {
    kind: 'compact',
    user: `/compact${plan.keep ? ` ${plan.keep}` : ''}`,
    run_id: null,
    model: model || String(state.systemDefaults?.model || ''),
    started_at: new Date().toISOString(),
    keep: plan.keep,
    recentTurns: plan.recentTurns,
    olderTurnsCount: plan.olderTurns.length,
    compactedTurnCount: plan.compactedTurnCount
  };
  renderConversationStatus();
  setNote(`Starting model compaction for ${plan.olderTurns.length} earlier turn(s).`);
  return true;
}

function clearConversationMemory() {
  state.conversation = createEmptyConversationState();
  renderConversationStatus();
}

function clearTerminalSessionView() {
  if (!state.terminal) {
    return;
  }

  try {
    state.terminal.reset();
  } catch {
    try {
      state.terminal.clear();
    } catch {
      // ignore terminal reset failures
    }
  }
}

function startNewConversationSession() {
  clearConversationMemory();
  clearTerminalSessionView();
  els.task.value = '';
  state.attachments = [];
  renderAttachments();
  renderSlashHints();
  setNote(`Started a new local session for ${currentWorkdir() || 'current workspace'}.`);
}

function parseSlashCommand(text) {
  const value = String(text || '').trim();
  if (!value.startsWith('/')) {
    return null;
  }
  const [command = '', ...rest] = value.split(/\s+/);
  return {
    command: command.toLowerCase(),
    args: rest.join(' ').trim()
  };
}

function renderSlashHints(force = false) {
  if (!els.slashHints) {
    return;
  }

  const input = String(els.task.value || '').trimStart();
  if (!force && !input.startsWith('/')) {
    els.slashHints.hidden = true;
    els.slashHints.innerHTML = '';
    return;
  }

  const query = input.split(/\s+/, 1)[0].toLowerCase();
  const matches = SLASH_COMMANDS.filter((entry) => !query || entry.command.startsWith(query));
  const items = (matches.length ? matches : SLASH_COMMANDS)
    .map(
      (entry) => `
        <button type="button" class="slash-hint-card" data-slash-command="${escapeHtml(entry.command)}">
          <span class="slash-hint-name">${escapeHtml(entry.command)}</span>
          <span class="slash-hint-copy">${escapeHtml(entry.description)}</span>
        </button>
      `
    )
    .join('');

  els.slashHints.hidden = false;
  els.slashHints.innerHTML = items;
}

function renderConversationStatus() {
  if (!els.conversationStatus) {
    return;
  }

  const turnCount = state.conversation.turns.length;
  const compacted = Number(state.conversation.compacted_turn_count || 0);
  const pending = state.conversation.pendingTurn ? ' · pending response' : '';
  const compactText = compacted > 0 ? ` · compacted ${compacted} earlier turn(s)` : ' · no compacted context';
  els.conversationStatus.textContent = `thread: ${turnCount} turn${turnCount === 1 ? '' : 's'}${compactText}${pending}`;
  renderThreadList();
  renderConversationThread();
  persistConversationForWorkspace(state.conversationWorkspaceKey || currentWorkspaceStorageKey(), state.conversation);
}

function renderThreadList() {
  if (!els.threadList) {
    return;
  }

  const turns = Array.isArray(state.conversation.turns) ? state.conversation.turns : [];
  const pendingTurn = state.conversation.pendingTurn;
  const compacted = Number(state.conversation.compacted_turn_count || 0);
  const workspaceLabel = workspaceShortLabel();
  const cards = [];

  cards.push(`
    <article class="thread-item active">
      <div class="thread-item-top">
        <span class="thread-item-title">${escapeHtml(workspaceLabel)}</span>
        <span class="thread-item-meta">${escapeHtml(`${turns.length} turn${turns.length === 1 ? '' : 's'}`)}</span>
      </div>
      <div class="thread-item-copy">${escapeHtml(
        state.threadsCollapsed
          ? `${compacted > 0 ? `compacted ${compacted} earlier turn(s) · ` : ''}turns folded`
          : compacted > 0
            ? `compacted ${compacted} earlier turn(s)`
            : 'live local conversation memory'
      )}</div>
    </article>
  `);

  if (!state.threadsCollapsed) {
    const recentTurns = turns.slice(-6).reverse();
    for (const [offset, turn] of recentTurns.entries()) {
      const turnIndex = turns.length - offset;
      const preview = String(turn?.user || turn?.assistant || '').trim();
      const model = String(turn?.model || '').trim();
      cards.push(`
        <article class="thread-item">
          <div class="thread-item-top">
            <span class="thread-item-title">${escapeHtml(`turn ${turnIndex}`)}</span>
            ${model ? `<span class="thread-item-meta">${escapeHtml(model)}</span>` : ''}
          </div>
          <div class="thread-item-copy">${escapeHtml(truncateText(preview || 'no text', 120))}</div>
        </article>
      `);
    }

    if (pendingTurn?.user) {
      cards.push(`
        <article class="thread-item pending">
          <div class="thread-item-top">
            <span class="thread-item-title">pending</span>
            <span class="thread-item-meta">${escapeHtml(String(pendingTurn.model || ''))}</span>
          </div>
          <div class="thread-item-copy">${escapeHtml(truncateText(String(pendingTurn.user || ''), 120))}</div>
        </article>
      `);
    }
  }

  els.threadList.innerHTML = cards.join('');
  setThreadsCollapsed(state.threadsCollapsed);
}

function scrollConversationThreadToBottom() {
  if (!els.conversationThread) {
    return;
  }
  els.conversationThread.scrollTop = els.conversationThread.scrollHeight;
}

function renderConversationThread() {
  if (!els.conversationThread) {
    return;
  }

  const turns = Array.isArray(state.conversation.turns) ? state.conversation.turns : [];
  const compactedSummary = String(state.conversation.compacted_summary || '').trim();
  const pendingTurn = state.conversation.pendingTurn;

  if (!turns.length && !compactedSummary && !pendingTurn) {
    els.conversationThread.innerHTML = '<div class="empty-hint">当前还没有多轮对话内容。</div>';
    scrollConversationThreadToBottom();
    return;
  }

  const blocks = [];

  if (compactedSummary) {
    blocks.push(`
      <article class="conversation-memory-card">
        <div class="conversation-memory-head">
          <span class="conversation-memory-label">compacted memory</span>
          <span class="conversation-memory-meta">${escapeHtml(
            `${Number(state.conversation.compacted_turn_count || 0)} earlier turn(s)`
          )}</span>
        </div>
        <div class="conversation-memory-body">${escapeHtml(compactedSummary)}</div>
      </article>
    `);
  }

  for (const [index, turn] of turns.entries()) {
    const turnLabel = `turn ${index + 1}`;
    const modelLabel = String(turn?.model || '').trim();
    const assistantText = String(turn?.assistant || '').trim();
    blocks.push(`
      <article class="conversation-turn" data-turn-index="${index + 1}">
        <div class="conversation-turn-head">
          <span class="conversation-turn-label">${escapeHtml(turnLabel)}</span>
          ${modelLabel ? `<span class="conversation-turn-meta">${escapeHtml(modelLabel)}</span>` : ''}
        </div>
        <div class="conversation-bubble-row is-user">
          <div class="conversation-bubble role-user">
            <div class="conversation-bubble-meta">user</div>
            <div class="conversation-bubble-text">${escapeHtml(String(turn?.user || ''))}</div>
          </div>
        </div>
        ${
          assistantText
            ? `
                <div class="conversation-bubble-row is-assistant">
                  <div class="conversation-bubble role-assistant">
                    <div class="conversation-bubble-meta">assistant</div>
                    <div class="conversation-bubble-text">${renderMarkdownHtml(assistantText)}</div>
                  </div>
                </div>
              `
            : ''
        }
      </article>
    `);
  }

  if (pendingTurn?.user) {
    if (pendingTurn.kind === 'compact') {
      blocks.push(`
        <article class="conversation-memory-card pending">
          <div class="conversation-memory-head">
            <span class="conversation-memory-label">compacting memory</span>
            <span class="conversation-memory-meta">${escapeHtml(
              `keep ${Number(pendingTurn.keep || 0)} recent turn(s)`
            )}</span>
          </div>
          <div class="conversation-memory-body">${escapeHtml(
            `Running a real model compaction pass for ${Number(pendingTurn.olderTurnsCount || 0)} earlier turn(s).`
          )}</div>
        </article>
      `);
      els.conversationThread.innerHTML = blocks.join('');
      scrollConversationThreadToBottom();
      return;
    }

    blocks.push(`
      <article class="conversation-turn pending">
        <div class="conversation-turn-head">
          <span class="conversation-turn-label">pending turn</span>
        </div>
        <div class="conversation-bubble-row is-user">
          <div class="conversation-bubble role-user">
            <div class="conversation-bubble-meta">user</div>
            <div class="conversation-bubble-text">${escapeHtml(String(pendingTurn.user || ''))}</div>
          </div>
        </div>
        <div class="conversation-bubble-row is-assistant">
          <div class="conversation-bubble role-pending">
            <div class="conversation-bubble-meta">assistant</div>
            <div class="conversation-bubble-text conversation-bubble-placeholder">Waiting for final response...</div>
          </div>
        </div>
      </article>
    `);
  }

  els.conversationThread.innerHTML = blocks.join('');
  scrollConversationThreadToBottom();
}

function renderSystemDefaults(defaults) {
  state.systemDefaults = defaults && typeof defaults === 'object' ? defaults : null;
  const systemModel = String(state.systemDefaults?.model || '').trim();
  if (systemModel) {
    els.model.placeholder = systemModel;
    if (!state.modelTouched && !els.model.value.trim()) {
      els.model.value = systemModel;
    }
  }
  renderModelPickerState();
}

function currentModelValue() {
  return String(els.model.value || '').trim() || String(state.systemDefaults?.model || '').trim();
}

function applyModelSelection(value) {
  const requested = String(value || '').trim();
  const normalized =
    requested.toLowerCase() === 'default' || requested.toLowerCase() === 'system'
      ? String(state.systemDefaults?.model || '').trim()
      : requested;

  els.model.value = normalized;
  state.modelTouched = Boolean(els.model.value.trim());
  renderModelPickerState();
  return normalized;
}

function extractLatestAssistantText(runId) {
  const runEvents = state.events
    .filter((entry) => entry.runId === runId)
    .slice()
    .sort((left, right) => Number(left.seq || 0) - Number(right.seq || 0));
  if (!runEvents.length) {
    return '';
  }
  const rounds = buildResponseFlow(runEvents[runEvents.length - 1]);
  const latest = rounds
    .map((round) => round.response?.texts?.join('\n\n').trim() || '')
    .filter(Boolean)
    .at(-1);
  return latest || '';
}

function extractLatestTurnArtifacts(runId) {
  const runEvents = state.events
    .filter((entry) => entry.runId === runId)
    .slice()
    .sort((left, right) => Number(left.seq || 0) - Number(right.seq || 0));
  if (!runEvents.length) {
    return { assistant: '', tools: [] };
  }

  const rounds = buildResponseFlow(runEvents[runEvents.length - 1]);
  const latest = rounds.at(-1) || null;
  if (!latest) {
    return { assistant: '', tools: [] };
  }

  const assistant = latest.response?.texts?.join('\n\n').trim() || '';
  const tools = Array.isArray(latest.tools)
    ? latest.tools
        .map((tool, index) => {
          const status = computeToolStatus(tool);
          const responsePayload = toolResponsePayload(tool);
          const responseSections = buildToolResponseSections(responsePayload, status);
          const response = responseSections.length
            ? responseSections.map((section) => `${section.label}: ${section.text}`).join('\n\n')
            : summarizeToolResponseText(tool, status);
          const call = summarizeToolCallText(tool);
          if (!call && !response) {
            return null;
          }
          return {
            id: tool.id || `tool-${runId}-${index + 1}`,
            kind: String(tool.kind || tool.itemType || 'tool').trim(),
            status,
            call: String(call || '').trim(),
            response: String(response || '').trim()
          };
        })
        .filter(Boolean)
    : [];

  return { assistant, tools };
}

function isPendingTerminalState(status = {}) {
  const stateValue = String(status?.state || '').trim().toLowerCase();
  return ['failed', 'stopped', 'cancelled', 'canceled', 'aborted'].includes(stateValue);
}

function finalizePendingConversationTurn(status = {}, options = {}) {
  const pending = state.conversation.pendingTurn;
  if (!pending) {
    return false;
  }

  const force = Boolean(options?.force);
  const terminal = isPendingTerminalState(status);
  const terminalState = String(status?.state || '').trim().toLowerCase() || 'stopped';
  if (!pending.run_id) {
    if (force || terminal) {
      state.conversation.pendingTurn = null;
      renderConversationStatus();
      return true;
    }
    return false;
  }

  const artifacts = extractLatestTurnArtifacts(pending.run_id);
  const assistant = artifacts.assistant || extractLatestAssistantText(pending.run_id);
  if (pending.kind === 'compact') {
    if (assistant) {
      state.conversation.compacted_summary = assistant;
      state.conversation.compacted_turn_count = Number(pending.compactedTurnCount || 0);
      state.conversation.turns = Array.isArray(pending.recentTurns) ? pending.recentTurns : state.conversation.turns;
      setNote(
        `Compacted ${Number(pending.olderTurnsCount || 0)} earlier turn(s) via model. Keeping ${Array.isArray(pending.recentTurns) ? pending.recentTurns.length : 0} recent turn(s).`
      );
    } else if (terminal) {
      setNote(`Run #${pending.run_id} ended (${terminalState}) before a compacted summary was captured.`, true);
    } else if (!force) {
      return false;
    }
    state.conversation.pendingTurn = null;
    renderConversationStatus();
    return true;
  }

  if (assistant) {
    state.conversation.turns = [
      ...state.conversation.turns,
      {
        id: `turn-${pending.run_id}`,
        run_id: pending.run_id,
        model: pending.model || String(els.model.value || '').trim() || String(state.systemDefaults?.model || ''),
        user: pending.user,
        assistant,
        tools: artifacts.tools || []
      }
    ];
  } else if (terminal) {
    setNote(`Run #${pending.run_id} ended (${terminalState}) before a final assistant response was captured.`, true);
  } else if (!force) {
    return false;
  }

  state.conversation.pendingTurn = null;
  renderConversationStatus();
  return true;
}

function handleComposerSlashCommand(task) {
  const slash = parseSlashCommand(task);
  if (!slash) {
    return false;
  }

  if (slash.command === '/compact') {
    const keep = Number.parseInt(slash.args || '', 10);
    const started = startModelCompaction({
      keep: Number.isFinite(keep) && keep >= 0 ? keep : 0
    });
    if (started) {
      els.task.value = '';
    }
    renderSlashHints(started ? false : true);
    return true;
  }

  if (slash.command === '/clear' || slash.command === '/reset') {
    clearConversationMemory();
    els.task.value = '';
    renderSlashHints();
    setNote('Local thread memory cleared.');
    return true;
  }

  if (slash.command === '/model') {
    const requested = String(slash.args || '').trim();
    if (requested) {
      const model = applyModelSelection(requested);
      els.task.value = '';
      renderSlashHints();
      setNote(
        model
          ? `Model set to ${model}`
          : 'Model reset to system default placeholder'
      );
      return true;
    }

    const current = currentModelValue() || '-';
    const system = String(state.systemDefaults?.model || '').trim() || '-';
    setNote(`Model status -> current: ${current} · system default: ${system}`);
    renderSlashHints(true);
    return true;
  }

  if (slash.command === '/status') {
    const turnCount = state.conversation.turns.length;
    const compacted = Number(state.conversation.compacted_turn_count || 0);
    const pending = state.conversation.pendingTurn ? 'yes' : 'no';
    const cwd = currentWorkdir() || '-';
    const socket =
      state.ws?.readyState === WebSocket.OPEN
        ? 'connected'
        : state.ws?.readyState === WebSocket.CONNECTING
          ? 'connecting'
          : 'disconnected';
    const runner = String(els.stateBadge.textContent || '').replace(/^state:\s*/i, '').trim() || 'idle';
    const model = currentModelValue() || '-';
    els.task.value = '';
    renderSlashHints();
    setNote(
      `Status -> thread ${turnCount} turn(s), compacted ${compacted}, pending ${pending}, model ${model}, runner ${runner}, socket ${socket}, cwd ${cwd}`
    );
    return true;
  }

  if (slash.command === '/help') {
    renderSlashHints(true);
    setNote('Supported slash commands: /compact, /clear, /reset, /model, /status, /help');
    return true;
  }

  setNote(`Unsupported slash command: ${slash.command}`, true);
  renderSlashHints(true);
  return true;
}

function setNote(text, isError = false) {
  els.note.textContent = text;
  els.note.dataset.error = isError ? '1' : '0';
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(String(payload?.error || payload?.message || `Request failed: ${response.status}`));
  }
  return payload;
}

function currentWorkdir() {
  return String(els.workdir.value || '').trim();
}

function normalizeWorkspaceRelative(value) {
  const raw = String(value || '').trim();
  if (!raw || raw === '.' || raw === './') {
    return '';
  }
  return raw.replaceAll('\\', '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

function clearWorkspaceTreeState({ clearRoot = false } = {}) {
  state.workspaceTreeEntries = new Map();
  state.workspaceTreeLoaded = new Set();
  state.workspaceTreeExpanded = new Set();
  state.workspaceTreeLoading = new Set();
  state.workspaceTreeSelected = '';
  if (clearRoot) {
    state.workspaceTreeRoot = '';
  }
}

function renderWorkspaceTree() {
  if (!els.workspaceTree) {
    return;
  }

  const root = String(state.workspaceTreeRoot || currentWorkdir() || '').trim();
  if (!root) {
    els.workspaceTree.innerHTML = '<div class="empty-hint">请先设置 workdir。</div>';
    return;
  }
  const rootExpanded = state.workspaceTreeExpanded.has('');
  const rootSelected = state.workspaceTreeSelected === '';
  const rootIcon = rootExpanded ? '▾' : '▸';
  const rootRowClass = [
    'workspace-tree-entry',
    'workspace-tree-root-entry',
    'is-directory',
    rootSelected ? 'is-selected' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const renderBranch = (parentRelative = '', depth = 0) => {
    const key = normalizeWorkspaceRelative(parentRelative);
    const entries = state.workspaceTreeEntries.get(key) || [];
    const loading = state.workspaceTreeLoading.has(key);

    if (loading && !entries.length) {
      return '<div class="workspace-tree-loading">loading...</div>';
    }

    if (!entries.length) {
      return depth === 0
        ? '<div class="empty-hint">当前目录为空，或暂未加载目录结构。</div>'
        : '<div class="workspace-tree-empty">empty</div>';
    }

    const items = entries
      .map((entry) => {
        const rel = normalizeWorkspaceRelative(entry.relative || '');
        const isDir = entry.type === 'directory';
        const expanded = isDir && state.workspaceTreeExpanded.has(rel);
        const isSelected = state.workspaceTreeSelected === rel;
        const child = isDir && expanded ? `<div class="workspace-tree-children">${renderBranch(rel, depth + 1)}</div>` : '';
        const icon = isDir ? (expanded ? '▾' : '▸') : '·';
        const rowClass = [
          'workspace-tree-entry',
          isDir ? 'is-directory' : 'is-file',
          isSelected ? 'is-selected' : ''
        ]
          .filter(Boolean)
          .join(' ');

        return `
          <li class="workspace-tree-item depth-${depth}">
            <button
              type="button"
              class="${rowClass}"
              data-workspace-type="${escapeHtml(entry.type || 'file')}"
              data-workspace-relative="${escapeHtml(rel)}"
              title="${escapeHtml(entry.path || rel || entry.name || '')}"
            >
              <span class="workspace-tree-caret">${icon}</span>
              <span class="workspace-tree-name">${escapeHtml(entry.name || rel || '/')}</span>
            </button>
            ${child}
          </li>
        `;
      })
      .join('');

    return `<ul class="workspace-tree-list depth-${depth}">${items}</ul>`;
  };

  const children = rootExpanded ? renderBranch('', 0) : '';
  els.workspaceTree.innerHTML = `
    <button
      type="button"
      class="${rootRowClass}"
      data-workspace-type="directory"
      data-workspace-relative=""
      title="${escapeHtml(root)}"
    >
      <span class="workspace-tree-caret">${rootIcon}</span>
      <span class="workspace-tree-name">${escapeHtml(root)}</span>
    </button>
    ${children}
  `;
}

async function loadWorkspaceTree(relative = '', { silent = true } = {}) {
  const cwd = currentWorkdir();
  if (!cwd) {
    clearWorkspaceTreeState({ clearRoot: true });
    renderWorkspaceTree();
    return;
  }

  const normalizedRelative = normalizeWorkspaceRelative(relative);
  if (state.workspaceTreeLoading.has(normalizedRelative)) {
    return;
  }

  state.workspaceTreeLoading.add(normalizedRelative);
  renderWorkspaceTree();

  try {
    const query = new URLSearchParams();
    query.set('cwd', cwd);
    if (normalizedRelative) {
      query.set('relative', normalizedRelative);
    }

    const payload = await fetchJson(`/api/workspace/tree?${query.toString()}`);
    const payloadRelative = normalizeWorkspaceRelative(payload?.relative || '');
    const entries = Array.isArray(payload?.entries) ? payload.entries : [];

    state.workspaceTreeRoot = String(payload?.root || cwd).trim();
    state.workspaceTreeEntries.set(payloadRelative, entries);
    state.workspaceTreeLoaded.add(payloadRelative);
  } catch (error) {
    if (!silent) {
      setNote(String(error.message || error), true);
    }
  } finally {
    state.workspaceTreeLoading.delete(normalizeWorkspaceRelative(relative));
    renderWorkspaceTree();
  }
}

function refreshWorkspaceTree({ silent = true } = {}) {
  clearWorkspaceTreeState({ clearRoot: false });
  renderWorkspaceTree();
  return loadWorkspaceTree('', { silent });
}

function handleWorkspaceTreeClick(event) {
  const button = event.target.closest('[data-workspace-relative]');
  if (!button) {
    return;
  }

  const relative = normalizeWorkspaceRelative(button.dataset.workspaceRelative || '');
  const type = String(button.dataset.workspaceType || 'file');
  state.workspaceTreeSelected = relative;

  if (type === 'directory') {
    if (state.workspaceTreeExpanded.has(relative)) {
      state.workspaceTreeExpanded.delete(relative);
      renderWorkspaceTree();
      return;
    }

    state.workspaceTreeExpanded.add(relative);
    if (!state.workspaceTreeLoaded.has(relative)) {
      loadWorkspaceTree(relative, { silent: true }).catch(() => {});
      return;
    }
    renderWorkspaceTree();
    return;
  }

  const root = String(state.workspaceTreeRoot || currentWorkdir() || '').trim();
  const normalizedRel = relative.replaceAll('/', '/');
  setNote(normalizedRel ? `Selected file: ${root}/${normalizedRel}` : `Selected file in ${root}`);
  renderWorkspaceTree();
}

function attachmentPayload() {
  return state.attachments
    .filter((attachment) => attachment?.status === 'ready' && attachment.path)
    .map((attachment) => ({
      id: attachment.id,
      name: attachment.name,
      original_name: attachment.original_name || attachment.name,
      kind: attachment.kind,
      path: attachment.path,
      size: attachment.size,
      mime_type: attachment.mime_type || attachment.type || ''
    }));
}

function renderAttachments() {
  els.attachmentList.innerHTML = '';

  if (!state.attachments.length) {
    els.attachmentList.innerHTML = '<div class="empty-hint">当前没有附加图片或文件。</div>';
    return;
  }

  for (const attachment of state.attachments) {
    const card = document.createElement('article');
    card.className = 'attachment-chip';
    card.dataset.status = attachment.status || 'ready';

    const thumb = document.createElement('div');
    thumb.className = 'attachment-thumb';
    if (attachment.preview_url && attachment.kind === 'image') {
      const img = document.createElement('img');
      img.src = attachment.preview_url;
      img.alt = attachment.name || 'attachment preview';
      thumb.appendChild(img);
    } else {
      thumb.textContent = attachment.kind === 'image' ? 'IMG' : 'FILE';
    }

    const body = document.createElement('div');
    body.className = 'attachment-body';

    const title = document.createElement('div');
    title.className = 'attachment-title';
    title.textContent = attachment.original_name || attachment.name || 'attachment';

    const meta = document.createElement('div');
    meta.className = 'attachment-meta';
    const metaParts = [attachmentMetaLine(attachment)];
    if (attachment.status === 'uploading') {
      metaParts.push('uploading');
    } else if (attachment.status === 'error') {
      metaParts.push(attachment.error || 'upload failed');
    } else if (attachment.path) {
      metaParts.push(truncateText(attachment.path, 72));
    }
    meta.textContent = metaParts.filter(Boolean).join(' · ');

    body.appendChild(title);
    body.appendChild(meta);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ghost mini attachment-remove';
    remove.textContent = 'remove';
    remove.disabled = attachment.status === 'uploading';
    remove.addEventListener('click', () => {
      if (attachment.preview_url) {
        URL.revokeObjectURL(attachment.preview_url);
      }
      state.attachments = state.attachments.filter((entry) => entry.id !== attachment.id);
      renderAttachments();
    });

    card.appendChild(thumb);
    card.appendChild(body);
    card.appendChild(remove);
    els.attachmentList.appendChild(card);
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = reader.result;
      if (typeof value === 'string') {
        resolve(value);
        return;
      }
      reject(new Error('failed to read file'));
    };
    reader.onerror = () => reject(reader.error || new Error('failed to read file'));
    reader.readAsDataURL(file);
  });
}

async function uploadAttachmentFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) {
    return;
  }

  const pending = files.map((file) => {
    state.attachmentSeq += 1;
    return {
      id: `local-attachment-${state.attachmentSeq}`,
      name: file.name,
      original_name: file.name,
      kind: isImageAttachment(file.type, file.name) ? 'image' : 'file',
      type: file.type || '',
      mime_type: file.type || '',
      size: file.size,
      status: 'uploading',
      preview_url: isImageAttachment(file.type, file.name) ? URL.createObjectURL(file) : ''
    };
  });

  state.attachments = [...state.attachments, ...pending];
  state.uploadPending = true;
  renderAttachments();
  setNote(`Uploading ${files.length} attachment(s)...`);

  try {
    const encodedFiles = await Promise.all(
      files.map(async (file) => {
        const dataUrl = await readFileAsDataUrl(file);
        const commaIndex = dataUrl.indexOf(',');
        return {
          name: file.name,
          type: file.type || '',
          size: file.size,
          kind: isImageAttachment(file.type, file.name) ? 'image' : 'file',
          content_base64: commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl
        };
      })
    );

    const payload = await fetchJson('/api/attachments', {
      method: 'POST',
      headers: {
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        cwd: currentWorkdir() || undefined,
        files: encodedFiles
      })
    });

    const uploaded = Array.isArray(payload?.attachments) ? payload.attachments : [];
    state.attachments = state.attachments.map((entry, index) => {
      const next = uploaded[index];
      if (!pending.some((pendingEntry) => pendingEntry.id === entry.id)) {
        return entry;
      }
      if (!next) {
        return {
          ...entry,
          status: 'error',
          error: 'upload missing'
        };
      }
      return {
        ...entry,
        ...next,
        id: next.id || entry.id,
        original_name: next.original_name || entry.original_name,
        name: next.name || entry.name,
        kind: next.kind || entry.kind,
        mime_type: next.mime_type || entry.mime_type,
        size: Number.isFinite(next.size) ? next.size : entry.size,
        path: next.path || entry.path,
        status: 'ready'
      };
    });
    setNote(`Attached ${uploaded.length} input file(s) to the next request.`);
  } catch (error) {
    state.attachments = state.attachments.map((entry) => {
      if (!pending.some((pendingEntry) => pendingEntry.id === entry.id)) {
        return entry;
      }
      return {
        ...entry,
        status: 'error',
        error: String(error.message || error)
      };
    });
    setNote(String(error.message || error), true);
  } finally {
    state.uploadPending = false;
    renderAttachments();
    els.attachmentInput.value = '';
    els.imageInput.value = '';
    els.fileInput.value = '';
  }
}

function setWorkspaceGuardState(kind) {
  els.workspaceGuard.dataset.state = kind;
  els.workspaceGuardBadge.textContent = kind;
}

function renderWorkspaceGuard(workspace) {
  state.workspace = workspace || null;

  if (!workspace) {
    setWorkspaceGuardState('checking');
    els.workspaceGuardTitle.textContent = 'workspace precheck';
    els.workspaceGuardText.textContent = '正在检查当前工作目录是否可直接运行 Codex...';
    els.workspaceGuardPath.textContent = '';
    els.mirrorWorkspace.hidden = true;
    els.mirrorWorkspace.disabled = true;
    els.recheckWorkspace.disabled = false;
    return;
  }

  const blocked = workspace.ok !== true;
  setWorkspaceGuardState(blocked ? 'blocked' : 'ready');
  els.workspaceGuardTitle.textContent = blocked ? 'workspace blocked' : 'workspace ready';
  els.workspaceGuardText.textContent = blocked
    ? workspace.blocker || '当前工作目录暂时不可用。'
    : 'ASCII workspace detected. Codex requests can reach the local proxy normally.';

  const detail = [`cwd: ${workspace.cwd || '-'}`];
  if (blocked && workspace.mirrorRecommended && workspace.mirrorPath) {
    detail.push(`mirror: ${workspace.mirrorPath}`);
  }
  els.workspaceGuardPath.textContent = detail.join('\n');
  els.mirrorWorkspace.hidden = !workspace.mirrorRecommended;
  els.mirrorWorkspace.disabled = !workspace.mirrorRecommended || state.mirrorPending;
  els.recheckWorkspace.disabled = false;
}

function renderWorkspaceGuardBusy(text) {
  setWorkspaceGuardState('checking');
  els.workspaceGuardTitle.textContent = 'workspace precheck';
  els.workspaceGuardText.textContent = text;
  els.workspaceGuardPath.textContent = currentWorkdir() ? `cwd: ${currentWorkdir()}` : '';
  els.mirrorWorkspace.hidden = false;
  els.mirrorWorkspace.disabled = true;
  els.recheckWorkspace.disabled = true;
}

function workspaceAutoMirrorKey(workspace, fallback = '') {
  return String(workspace?.cwd || fallback || currentWorkdir() || '').trim();
}

async function maybeAutoMirrorWorkspace(workspace, { requestedCwd = '', silent = false } = {}) {
  const blocked = workspace?.ok !== true;
  if (!workspace || !blocked || !workspace.mirrorRecommended || !workspace.mirrorPath || state.mirrorPending) {
    return false;
  }

  const key = workspaceAutoMirrorKey(workspace, requestedCwd);
  if (!key) {
    return false;
  }

  const current = currentWorkdir();
  if (current && current !== key) {
    return false;
  }

  if (state.autoMirrorAttemptedCwds.has(key)) {
    return false;
  }

  state.autoMirrorAttemptedCwds.add(key);
  if (state.autoMirrorAttemptedCwds.size > 64) {
    const entries = Array.from(state.autoMirrorAttemptedCwds);
    state.autoMirrorAttemptedCwds = new Set(entries.slice(-32));
  }

  if (!silent) {
    setNote('Non-ASCII workspace detected, auto-mirroring to /tmp...');
  }
  await mirrorCurrentWorkspace({ auto: true, sourceCwd: key });
  return true;
}

async function refreshWorkspaceCheck({ silent = false, cwd } = {}) {
  const target = String(cwd || currentWorkdir() || '').trim();
  renderWorkspaceGuard(null);

  try {
    const query = target ? `?cwd=${encodeURIComponent(target)}` : '';
    const payload = await fetchJson(`/api/workspace/check${query}`);
    const workspace = payload.workspace || null;
    renderWorkspaceGuard(workspace);
    if (await maybeAutoMirrorWorkspace(workspace, { requestedCwd: target, silent })) {
      return;
    }
    if (!silent && payload.workspace?.ok) {
      setNote(`Workspace ready: ${payload.workspace.cwd}`);
    }
  } catch (error) {
    setWorkspaceGuardState('blocked');
    els.workspaceGuardTitle.textContent = 'workspace blocked';
    els.workspaceGuardText.textContent = String(error.message || error);
    els.workspaceGuardPath.textContent = target ? `cwd: ${target}` : '';
    els.mirrorWorkspace.hidden = true;
    els.mirrorWorkspace.disabled = true;
    els.recheckWorkspace.disabled = false;
    if (!silent) {
      setNote(String(error.message || error), true);
    }
  }
}

async function mirrorCurrentWorkspace({ auto = false, sourceCwd = '' } = {}) {
  const cwd = String(sourceCwd || currentWorkdir() || '').trim();
  if (state.mirrorPending) {
    return;
  }

  state.mirrorPending = true;
  renderWorkspaceGuardBusy(
    auto
      ? 'Non-ASCII workspace detected. Auto-creating ASCII mirror under /tmp...'
      : 'Creating ASCII mirror under /tmp...'
  );

  try {
    const payload = await fetchJson('/api/workspace/mirror', {
      method: 'POST',
      headers: {
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        cwd: cwd || undefined
      })
    });

    const mirrorPath = String(payload?.mirror?.path || '').trim();
    if (mirrorPath) {
      persistConversationForWorkspace(state.conversationWorkspaceKey || currentWorkspaceStorageKey(cwd), state.conversation);
      els.workdir.value = mirrorPath;
      switchConversationWorkspace({ cwd: mirrorPath, force: true, carryCurrent: true });
      refreshWorkspaceTree({ silent: true }).catch(() => {});
    }

    renderWorkspaceGuard(payload.workspace || null);
    setNote(
      payload?.mirror?.created
        ? `${auto ? 'Auto mirror ready' : 'Workspace mirrored'} -> ${mirrorPath}`
        : `${auto ? 'Auto mirror reused' : 'Using existing ASCII mirror'} ${mirrorPath}`,
      false
    );
    state.terminal.write(`\r\n[codex-viewer] workspace mirror ready: ${mirrorPath}\r\n`);
  } catch (error) {
    setNote(String(error.message || error), true);
    renderWorkspaceGuard(state.workspace);
    state.terminal.write(`\r\n[codex-viewer] workspace mirror failed: ${String(error.message || error)}\r\n`);
  } finally {
    state.mirrorPending = false;
    if (state.workspace) {
      renderWorkspaceGuard(state.workspace);
    }
  }
}

function scheduleWorkspaceCheck() {
  if (state.workspaceCheckTimer) {
    clearTimeout(state.workspaceCheckTimer);
  }
  state.workspaceCheckTimer = setTimeout(() => {
    refreshWorkspaceCheck({ silent: true }).catch(() => {});
  }, 250);
}

function setSocketState(online) {
  els.socketBadge.textContent = `socket: ${online ? 'online' : 'offline'}`;
  els.socketBadge.className = online ? 'pill online' : 'pill offline';
}

function clearWsHeartbeat() {
  if (state.wsPingTimer) {
    clearInterval(state.wsPingTimer);
    state.wsPingTimer = null;
  }
  if (state.wsPongTimer) {
    clearTimeout(state.wsPongTimer);
    state.wsPongTimer = null;
  }
}

function startWsHeartbeat() {
  clearWsHeartbeat();
  state.wsPingTimer = setInterval(() => {
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
      clearWsHeartbeat();
      return;
    }

    send({ type: 'ping' });
    if (state.wsPongTimer) {
      clearTimeout(state.wsPongTimer);
    }
    state.wsPongTimer = setTimeout(() => {
      try {
        state.ws?.close();
      } catch {
        // ignore
      }
    }, 15000);
  }, 10000);
}

async function describeSocketClose() {
  try {
    await fetchJson('/api/health');
    return 'WebSocket disconnected, retrying... (HTTP server is still reachable)';
  } catch {
    return 'WebSocket disconnected, retrying...';
  }
}

function setRunnerState(status) {
  const runner = status?.state || 'idle';
  const transport = status?.transport || '-';
  els.stateBadge.textContent = `state: ${runner}`;
  els.transportBadge.textContent = `transport: ${transport}`;
}

function renderProxy(proxy) {
  if (!proxy || !proxy.enabled) {
    els.proxyBadge.textContent = 'proxy: off';
    els.proxyBadge.className = 'pill offline';
    const detail = proxy?.error ? ` (${proxy.error})` : '';
    els.proxyText.textContent = `Direct proxy unavailable${detail}`;
    return;
  }

  const degraded = proxy.upstream_state === 'error';
  els.proxyBadge.textContent = degraded ? 'proxy: degraded' : `proxy: ${proxy.base_url || `${proxy.host}:${proxy.port}`}`;
  els.proxyBadge.className = degraded ? 'pill warn' : 'pill online';
  const warning = proxy.warning ? ` | ${proxy.warning}` : '';
  const upstream = proxy.openai_origin || proxy.chatgpt_origin || 'https://api.openai.com';
  const upstreamDetail = degraded && proxy.upstream_error ? ` | upstream: ${proxy.upstream_error}` : '';
  els.proxyText.textContent = `Direct proxy active -> ${upstream}${warning}${upstreamDetail}`;
}

function normalizeAppTab(value) {
  const tab = String(value || 'input').trim().toLowerCase();
  return ['input', 'visualization'].includes(tab) ? tab : 'input';
}

function normalizeViewerTab(value) {
  const tab = String(value || 'request').trim().toLowerCase();
  return ['request', 'timeline', 'terminal'].includes(tab) ? tab : 'request';
}

function refreshVisibleTerminalLayout() {
  if (state.appTab === 'visualization' && state.viewerTab === 'terminal') {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        fitAndResize();
        state.terminal?.focus();
      });
    });
  }
}

function renderAppTabState() {
  const active = normalizeAppTab(state.appTab);
  document.body.dataset.appTab = active;
  for (const button of els.appTabs || []) {
    const tab = String(button?.dataset?.appTab || '');
    const selected = tab === active;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }

  for (const pane of els.appPanes || []) {
    const tab = String(pane?.dataset?.appPane || '');
    pane.hidden = tab !== active;
  }

  refreshVisibleTerminalLayout();
}

function setAppTab(tab) {
  state.appTab = normalizeAppTab(tab);
  if (state.appTab !== 'input' && state.modelPickerOpen) {
    setModelPickerOpen(false);
  }
  renderAppTabState();
}

function renderViewerTabState() {
  const active = normalizeViewerTab(state.viewerTab);
  for (const button of els.viewerTabs || []) {
    const tab = String(button?.dataset?.viewTab || '');
    const selected = tab === active;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }

  for (const pane of els.viewerPanes || []) {
    const tab = String(pane?.dataset?.viewPane || '');
    pane.hidden = tab !== active;
  }

  refreshVisibleTerminalLayout();
}

function setViewerTab(tab) {
  state.viewerTab = normalizeViewerTab(tab);
  renderViewerTabState();
}

function normalizeDetailTab(value) {
  const tab = String(value || 'overview').trim().toLowerCase();
  return ['overview', 'request', 'response', 'protocol', 'json'].includes(tab) ? tab : 'overview';
}

function renderDetailTabState() {
  const active = normalizeDetailTab(state.detailTab);
  for (const button of els.detailTabs || []) {
    const tab = String(button?.dataset?.detailTab || '');
    const selected = tab === active;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }

  for (const pane of els.detailPanes || []) {
    const tab = String(pane?.dataset?.detailPane || '');
    pane.hidden = tab !== active;
  }
}

function setDetailTab(tab) {
  state.detailTab = normalizeDetailTab(tab);
  renderDetailTabState();
}

function renderStatus(status) {
  renderJsonPreviewCard(els.status, status || {}, {
    emptyText: 'No session status.',
    title: 'session status',
    rootLabel: 'status',
    buttonLabel: 'open status'
  });
  if (status?.cwd && !els.workdir.value.trim()) {
    els.workdir.value = status.cwd;
    scheduleWorkspaceCheck();
  }
  switchConversationWorkspace({ cwd: status?.cwd || currentWorkdir() || '', force: false });
  setRunnerState(status);
  if (status?.state === 'failed' && status?.error) {
    setNote(String(status.error), true);
  }
}

function renderStats(stats) {
  state.stats = {
    ...ZERO_STATS,
    ...(stats || {})
  };
  const data = state.stats;
  els.statEvents.textContent = formatNumber(data.event_count);
  els.statRequests.textContent = formatNumber(data.request_count);
  els.statResponses.textContent = formatNumber(data.response_count);
  els.statTools.textContent = formatNumber(data.tool_call_count);
  els.statErrors.textContent = formatNumber(data.error_count);
  els.statNetwork.textContent = formatNumber(data.network_count);
  els.statInputTokens.textContent = formatNumber(data.input_tokens);
  els.statCachedTokens.textContent = formatNumber(data.cached_input_tokens);
  els.statOutputTokens.textContent = formatNumber(data.output_tokens);
}

function eventBadgeClass(category) {
  return `event-badge cat-${String(category || 'system')}`;
}

function eventStatusTone(status) {
  const code = Number(status);
  if (!Number.isFinite(code)) {
    return '';
  }
  if (code >= 500) {
    return 'tone-error';
  }
  if (code >= 400) {
    return 'tone-warn';
  }
  if (code >= 200 && code < 400) {
    return 'tone-ok';
  }
  return '';
}

function eventTime(value) {
  try {
    return new Date(value).toLocaleTimeString();
  } catch {
    return String(value || '-');
  }
}

function parseEventTimestamp(value) {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function formatDurationMs(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms < 0) {
    return '';
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  }
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

function computeToolTiming(tool) {
  const startedAt =
    tool?.startedEvent?.timestamp ||
    tool?.callEvent?.timestamp ||
    tool?.completedEvent?.timestamp ||
    tool?.resultEvent?.timestamp ||
    null;
  const completedAt = tool?.completedEvent?.timestamp || tool?.resultEvent?.timestamp || null;
  const startMs = parseEventTimestamp(startedAt);
  const endMs = parseEventTimestamp(completedAt);
  const durationMs = startMs != null && endMs != null && endMs >= startMs ? endMs - startMs : null;
  return {
    startedAt,
    completedAt,
    durationMs,
    durationText: durationMs != null ? formatDurationMs(durationMs) : ''
  };
}

function eventMatchesFilter(event) {
  if (!shouldSurfaceEvent(event)) {
    return false;
  }
  if (state.filter === 'all') {
    return true;
  }
  if (state.filter === 'model') {
    return String(event?.type || '').startsWith('model.');
  }
  return event.category === state.filter;
}

function shouldSurfaceEvent(event) {
  const type = String(event?.type || '');
  if (type === 'model.response.delta') {
    return false;
  }

  if (type === 'network.ws.frame') {
    const frameType = String(event?.body_json?.type || '');
    if (!frameType) {
      return false;
    }

    const majorFrameTypes = new Set([
      'response.create',
      'response.output_item.done',
      'response.completed',
      'error'
    ]);
    return majorFrameTypes.has(frameType);
  }

  return true;
}

function latestSurfacedEvent(events) {
  const entries = Array.isArray(events) ? events : [];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (shouldSurfaceEvent(entries[index])) {
      return entries[index];
    }
  }
  return entries.length ? entries[entries.length - 1] : null;
}

function preferredInspectorFallbackEvent(events) {
  const entries = Array.isArray(events) ? events : [];
  if (!entries.length) {
    return null;
  }

  const priorities = [
    (event) => event?.type === 'model.response.completed',
    (event) => event?.type === 'model.response.message',
    (event) => event?.type === 'model.request',
    (event) => event?.type === 'network.response',
    (event) => event?.type === 'network.request',
    (event) => event?.type === 'session.request',
    (event) => shouldSurfaceEvent(event)
  ];

  for (const matcher of priorities) {
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      if (matcher(entries[index])) {
        return entries[index];
      }
    }
  }

  return entries[entries.length - 1] || null;
}

function isTimelineRoundStartEvent(event) {
  return (
    event?.type === 'network.ws.frame' &&
    event?.direction === 'client_to_server' &&
    event?.body_json?.type === 'response.create'
  );
}

function createTimelineGroup({ key, kind, label, index = 0 } = {}) {
  return {
    key,
    kind,
    label,
    index,
    events: [],
    sourceEventId: null,
    requestSeen: false,
    requestSummary: '',
    model: '',
    toolCount: 0,
    responseCount: 0,
    errorCount: 0,
    terminalState: ''
  };
}

function ensureTimelinePreludeGroup(groups) {
  const existing = groups.find((group) => group.kind === 'prelude');
  if (existing) {
    return existing;
  }
  const group = createTimelineGroup({
    key: 'timeline-prelude',
    kind: 'prelude',
    label: 'session'
  });
  groups.push(group);
  return group;
}

function buildTimelineGroups() {
  const surfaced = state.events
    .filter(shouldSurfaceEvent)
    .slice()
    .sort((left, right) => Number(left.seq || 0) - Number(right.seq || 0));

  if (!surfaced.length) {
    return [];
  }

  const groups = [];
  let currentRound = null;
  let roundIndex = 0;

  for (const event of surfaced) {
    if (isTimelineRoundStartEvent(event)) {
      const isContinuation = Boolean(event?.body_json?.previous_response_id);
      const currentIsSetupOnly =
        currentRound &&
        currentRound.requestSeen &&
        currentRound.toolCount === 0 &&
        currentRound.responseCount === 0 &&
        currentRound.errorCount === 0 &&
        currentRound.events.some((entry) => entry?.type === 'model.request' && entry?.payload?.request_phase === 'setup') &&
        currentRound.events.every(
          (entry) =>
            entry?.type === 'model.request' ||
            (entry?.type === 'network.ws.frame' && entry?.body_json?.type === 'response.create')
        );
      if (!currentRound || (!isContinuation && !currentIsSetupOnly)) {
        roundIndex += 1;
        currentRound = createTimelineGroup({
          key: `timeline-round-${roundIndex}`,
          kind: 'round',
          label: `round ${roundIndex}`,
          index: roundIndex
        });
        groups.push(currentRound);
      }
      currentRound.sourceEventId = currentRound.sourceEventId || event.id;
    } else if (event?.type === 'model.request') {
      const sourceEventId = event?.payload?.source_event_id || null;
      const isContinuation = event?.payload?.request_phase === 'continuation';
      const currentIsSetupOnly =
        currentRound &&
        currentRound.requestSeen &&
        currentRound.toolCount === 0 &&
        currentRound.responseCount === 0 &&
        currentRound.errorCount === 0 &&
        currentRound.events.some((entry) => entry?.type === 'model.request' && entry?.payload?.request_phase === 'setup');
      const sameRound =
        currentRound &&
        (isContinuation ||
          currentIsSetupOnly ||
          (!currentRound.requestSeen && (!sourceEventId || currentRound.sourceEventId === sourceEventId)));
      if (!sameRound) {
        roundIndex += 1;
        currentRound = createTimelineGroup({
          key: `timeline-round-${roundIndex}`,
          kind: 'round',
          label: `round ${roundIndex}`,
          index: roundIndex
        });
        currentRound.sourceEventId = sourceEventId || event.id;
        groups.push(currentRound);
      }
    }

    const target = currentRound || ensureTimelinePreludeGroup(groups);
    target.events.push(event);

    if (event?.type === 'model.request') {
      if (!target.requestSeen) {
        target.requestSummary = String(event?.payload?.input_preview || event?.summary || target.requestSummary || '').trim();
      }
      target.requestSeen = true;
      target.model = String(event?.payload?.model || event?.message_body?.model || target.model || '').trim();
    }

    if (event?.category === 'tool' || event?.type === 'model.tool_call') {
      target.toolCount += 1;
    }

    if (event?.category === 'response' || String(event?.type || '').startsWith('model.response')) {
      target.responseCount += 1;
    }

    if (event?.category === 'error' || event?.type === 'model.response.error') {
      target.errorCount += 1;
    }

    if (event?.type === 'session.started' && event?.payload?.pid) {
      target.terminalState = `pid ${event.payload.pid}`;
    }
  }

  return groups;
}

function describeEventView(event) {
  const category = String(event?.category || 'system');
  const type = String(event?.type || 'event');
  const info = {
    badge: category,
    kicker: type,
    title: prettyType(type),
    path: '',
    summary: String(event?.summary || type || 'event'),
    status: '',
    statusTone: '',
    chips: []
  };

  if (type === 'session.request') {
    const mode =
      event?.payload?.mode === 'compact'
        ? 'compact request'
        : event?.payload?.mode === 'task'
          ? 'task request'
          : 'command request';
    info.title = mode;
    info.path = String(event?.payload?.cwd || '');
    info.summary = String(event?.payload?.task || event?.payload?.command || event?.summary || mode);
    if (event?.payload?.model) {
      info.chips.push(`model ${event.payload.model}`);
    }
    if (event?.payload?.close_stdin === true) {
      info.chips.push('stdin closed');
    }
    return info;
  }

  if (type === 'session.started') {
    info.title = 'process started';
    info.path = String(event?.payload?.cwd || '');
    info.summary = String(event?.payload?.command || event?.summary || 'process started');
    if (event?.payload?.pid) {
      info.status = `pid ${event.payload.pid}`;
    }
    if (event?.payload?.transport) {
      info.chips.push(`transport ${event.payload.transport}`);
    }
    return info;
  }

  if (type === 'session.stopped') {
    info.title = 'session stop';
    info.summary = String(event?.summary || 'session stopped');
    return info;
  }

  if (type === 'model.request') {
    info.badge = 'request';
    info.title = `model request${event?.payload?.model ? ` -> ${event.payload.model}` : ''}`;
    info.path = shortUrl(event?.payload?.gateway_url || '');
    info.summary = String(event?.payload?.input_preview || event?.payload?.protocol_note || event?.summary || 'Model request');
    if (event?.payload?.request_phase) {
      info.chips.push(`phase ${event.payload.request_phase}`);
    }
    if (event?.payload?.previous_response_id) {
      info.chips.push(`prev ${event.payload.previous_response_id}`);
    }
    if (Number.isFinite(event?.message_body?.message_count)) {
      info.chips.push(`messages ${event.message_body.message_count}`);
    }
    if (Number.isFinite(event?.payload?.tool_context_count) && event.payload.tool_context_count > 0) {
      info.chips.push(`tool ctx ${event.payload.tool_context_count}`);
    }
    if (Number.isFinite(event?.payload?.tool_count) && event.payload.tool_count > 0) {
      info.chips.push(`tools ${event.payload.tool_count}`);
    }
    return info;
  }

  if (type === 'model.response.delta') {
    info.badge = 'response';
    info.title = 'model delta';
    info.path = shortUrl(event?.payload?.gateway_url || '');
    info.summary = String(event?.payload?.delta || event?.summary || 'delta');
    if (event?.payload?.response_id) {
      info.chips.push(`response ${event.payload.response_id}`);
    }
    return info;
  }

  if (type === 'model.response.message') {
    info.badge = 'response';
    info.title = 'model message';
    info.path = shortUrl(event?.payload?.gateway_url || '');
    info.summary = truncateText(event?.payload?.text || event?.summary || 'Model message', 180);
    return info;
  }

  if (type === 'model.response.completed') {
    info.badge = 'response';
    info.title = 'model completed';
    info.path = shortUrl(event?.payload?.gateway_url || '');
    info.summary = String(event?.summary || 'Model response completed');
    info.status = String(event?.payload?.status || 'completed');
    info.statusTone = 'tone-ok';
    if (event?.payload?.model) {
      info.chips.push(`model ${event.payload.model}`);
    }
    if (event?.usage) {
      info.chips.push(`in ${formatNumber(event.usage.input_tokens)}`);
      info.chips.push(`cached ${formatNumber(event.usage.cached_input_tokens)}`);
      info.chips.push(`out ${formatNumber(event.usage.output_tokens)}`);
    }
    return info;
  }

  if (type === 'model.response.error') {
    info.badge = 'error';
    info.title = 'model error';
    info.path = shortUrl(event?.payload?.gateway_url || '');
    info.summary = String(event?.summary || 'Model response error');
    info.status = 'error';
    info.statusTone = 'tone-error';
    return info;
  }

  if (category === 'network') {
    info.path = shortUrl(event?.url || '');

    if (type === 'network.request') {
      info.title = `${String(event?.method || 'GET').toUpperCase()} request`;
      if (event?.message_body?.model) {
        info.chips.push(`model ${event.message_body.model}`);
      }
      if (Number.isFinite(event?.message_body?.message_count)) {
        info.chips.push(`messages ${event.message_body.message_count}`);
      }
      if (Number.isFinite(event?.body_bytes)) {
        info.chips.push(formatBytes(event.body_bytes));
      }
      return info;
    }

    if (type === 'network.response') {
      info.title = `${String(event?.method || 'GET').toUpperCase()} response`;
      info.status = String(event?.status || '');
      info.statusTone = eventStatusTone(event?.status);
      if (event?.usage?.input_tokens || event?.usage?.output_tokens) {
        info.chips.push(
          `in ${formatNumber(event.usage.input_tokens)} / out ${formatNumber(event.usage.output_tokens)}`
        );
      }
      return info;
    }

    if (type === 'network.ws.frame') {
      const direction = event?.direction === 'client_to_server' ? 'ws send' : 'ws recv';
      const frameType = event?.body_json?.type || (event?.is_binary ? 'binary frame' : 'frame');
      info.title = `${direction} ${frameType}`;
      info.summary =
        event?.body_json?.type === 'response.output_text.delta'
          ? truncateText(event?.body_json?.delta || event?.summary || frameType, 180)
          : String(event?.summary || frameType);
      if (event?.direction === 'client_to_server' && Number.isFinite(event?.message_body?.message_count)) {
        info.chips.push(`messages ${event.message_body.message_count}`);
      }
      if (Number.isFinite(event?.body_bytes)) {
        info.chips.push(formatBytes(event.body_bytes));
      }
      return info;
    }

    if (type === 'network.ws.open') {
      info.title = 'websocket open';
      return info;
    }

    if (type === 'network.ws.close') {
      info.title = 'websocket close';
      if (event?.close_code != null) {
        info.status = `close ${event.close_code}`;
      }
      return info;
    }

    if (type === 'network.ws.error' || type === 'network.error') {
      info.title = 'network error';
      info.status = event?.error_code ? String(event.error_code) : 'error';
      info.statusTone = 'tone-error';
      return info;
    }
  }

  if (category === 'response' && typeof event?.item?.text === 'string' && event.item.text.trim()) {
    info.title = 'agent message';
    info.summary = truncateText(event.item.text, 180);
    return info;
  }

  if (category === 'tool') {
    info.title = 'tool execution';
    if (event?.item?.status) {
      info.status = String(event.item.status);
    }
    return info;
  }

  if (category === 'usage') {
    info.title = 'usage snapshot';
    if (event?.usage) {
      info.chips.push(`in ${formatNumber(event.usage.input_tokens)}`);
      info.chips.push(`cached ${formatNumber(event.usage.cached_input_tokens)}`);
      info.chips.push(`out ${formatNumber(event.usage.output_tokens)}`);
    }
    return info;
  }

  if (category === 'error') {
    info.title = 'error';
    info.status = 'error';
    info.statusTone = 'tone-error';
    return info;
  }

  return info;
}

function preferredDetailTabForEvent(event) {
  const type = String(event?.type || '');
  const category = String(event?.category || '');
  if (type === 'session.request' || type === 'model.request' || category === 'request') {
    return 'request';
  }
  if (type.startsWith('model.response') || category === 'response' || category === 'tool') {
    return 'response';
  }
  if (category === 'network') {
    return 'json';
  }
  return 'overview';
}

function createEventListItem(event) {
  const view = describeEventView(event);
  const li = document.createElement('li');
  li.className = `event-item lane-${String(view.badge || event?.category || 'system')}`;
  if (event.id === state.selectedEventId) {
    li.classList.add('active');
  }

  li.innerHTML = `
    <div class="event-top">
      <span class="event-time">${eventTime(event.timestamp)}</span>
      <span class="event-type">${escapeHtml(view.kicker || view.badge || 'event')}</span>
    </div>
    <div class="event-title">${escapeHtml(view.title)}</div>
  `;

  li.addEventListener('click', () => {
    state.selectedEventId = event.id;
    setAppTab('visualization');
    setViewerTab('request');
    setDetailTab(preferredDetailTabForEvent(event));
    renderEventList();
    renderEventDetail();
  });

  return li;
}

function renderTimelineGroupSummary(group, visibleEvents) {
  const metaBits = [
    `${visibleEvents.length} events`,
    group.model ? `model: ${group.model}` : '',
  ].filter(Boolean);

  return `
    <summary class="timeline-group-summary">
      <span class="timeline-group-title">${escapeHtml(group.label)}</span>
      <span class="timeline-group-kind">${metaBits.join(' · ')}</span>
    </summary>
  `;
}

function renderEventList() {
  els.eventList.innerHTML = '';
  const groups = buildTimelineGroups();
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      visibleEvents: group.events.filter(eventMatchesFilter)
    }))
    .filter((group) => group.visibleEvents.length > 0);

  if (!visibleGroups.length) {
    els.eventList.innerHTML = '<li class="empty-hint">当前没有可展示的 timeline 事件。</li>';
    return;
  }

  const latestRoundKey = [...visibleGroups].reverse().find((group) => group.kind === 'round')?.key || visibleGroups.at(-1)?.key;

  for (const group of visibleGroups) {
    const wrapper = document.createElement('li');
    wrapper.className = 'timeline-group';

    const details = document.createElement('details');
    details.className = `timeline-group-card kind-${group.kind}`;
    const containsSelected = group.visibleEvents.some((event) => event.id === state.selectedEventId);
    const storedOpen = state.timelineGroupsOpen[group.key];
    details.open = containsSelected || (typeof storedOpen === 'boolean' ? storedOpen : group.key === latestRoundKey);
    details.innerHTML = renderTimelineGroupSummary(group, group.visibleEvents);

    details.addEventListener('toggle', () => {
      state.timelineGroupsOpen[group.key] = details.open;
    });

    const items = document.createElement('ul');
    items.className = 'timeline-group-events';
    for (const event of group.visibleEvents) {
      items.appendChild(createEventListItem(event));
    }

    details.appendChild(items);
    wrapper.appendChild(details);
    els.eventList.appendChild(wrapper);
  }
}

function addFact(facts, label, value) {
  if (value == null) {
    return;
  }
  const text = typeof value === 'string' ? value.trim() : String(value);
  if (!text) {
    return;
  }
  facts.push({ label, value: text });
}

function buildInspectorFacts(event) {
  const facts = [];
  addFact(facts, 'category', event?.category);
  addFact(facts, 'type', event?.type);
  addFact(facts, 'time', eventTime(event?.timestamp));
  addFact(facts, 'run', event?.runId);
  addFact(facts, 'request id', event?.request_id);
  addFact(facts, 'method', event?.method);
  addFact(facts, 'url', event?.url ? shortUrl(event.url) : '');
  addFact(facts, 'status', event?.status);
  addFact(facts, 'direction', event?.direction);
  addFact(facts, 'model', event?.message_body?.model || event?.payload?.model);
  addFact(facts, 'protocol', event?.payload?.protocol_family);
  addFact(facts, 'transport', event?.payload?.transport);
  addFact(facts, 'messages', event?.message_body?.message_count);
  addFact(facts, 'body bytes', Number.isFinite(event?.body_bytes) ? formatBytes(event.body_bytes) : '');
  addFact(facts, 'close code', event?.close_code);
  addFact(facts, 'cwd', event?.payload?.cwd);
  addFact(facts, 'pid', event?.payload?.pid);
  addFact(facts, 'transport', event?.payload?.transport);
  addFact(facts, 'command', event?.payload?.command);
  addFact(facts, 'gateway url', event?.payload?.gateway_url);
  addFact(facts, 'source event', event?.payload?.source_event_id);
  addFact(facts, 'response id', event?.payload?.response_id);
  addFact(facts, 'error code', event?.error_code);
  addFact(facts, 'message', event?.message);
  return facts;
}

function addHighlight(list, label, value, tone = '') {
  if (value == null || value === '') {
    return;
  }
  list.push({
    label: String(label),
    value: String(value),
    tone: String(tone || '')
  });
}

function buildInspectorHighlights(event, view) {
  const chips = [];
  const { sessionRequest, modelRequest } = findRunRequestContext(event);
  const model =
    event?.payload?.model ||
    event?.message_body?.model ||
    modelRequest?.payload?.model ||
    modelRequest?.message_body?.model ||
    sessionRequest?.payload?.model ||
    '';

  addHighlight(chips, 'run', event?.runId, 'tone-neutral');
  addHighlight(chips, 'model', model, 'tone-request');
  if (event?.usage) {
    addHighlight(chips, 'tokens', `in ${formatNumber(event.usage.input_tokens)} / out ${formatNumber(event.usage.output_tokens)}`, 'tone-response');
  }
  if (view?.status) {
    addHighlight(chips, 'status', view.status, view.statusTone || '');
  }
  return chips.slice(0, 4);
}

function renderInspectorHighlights(highlights) {
  if (!els.eventHighlights) {
    return;
  }
  if (!Array.isArray(highlights) || !highlights.length) {
    els.eventHighlights.innerHTML = '<div class="empty-hint">先从左侧选择一个事件。</div>';
    return;
  }

  els.eventHighlights.innerHTML = highlights
    .map(
      (item) => `
        <article class="hero-highlight ${escapeHtml(item.tone || '')}">
          <div class="hero-highlight-label">${escapeHtml(item.label)}</div>
          <div class="hero-highlight-value">${escapeHtml(item.value)}</div>
        </article>
      `
    )
    .join('');
}

function buildInspectorMessages(event) {
  if (Array.isArray(event?.message_body?.messages) && event.message_body.messages.length > 0) {
    return event.message_body.messages.map((entry) => ({
      role: entry.role || 'unknown',
      text: entry.text || ''
    }));
  }

  if (event?.type === 'session.request') {
    if (event?.payload?.resolved_task && event.payload.resolved_task !== event.payload.task) {
      return [
        ...(event?.payload?.task ? [{ role: 'task', text: String(event.payload.task) }] : []),
        { role: 'resolved prompt', text: String(event.payload.resolved_task) }
      ];
    }
    if (event?.payload?.task) {
      return [{ role: 'task', text: String(event.payload.task) }];
    }
    if (event?.payload?.command) {
      return [{ role: 'command', text: String(event.payload.command) }];
    }
  }

  if (event?.type === 'model.request') {
    const normalizedInput = event?.payload?.normalized_messages;
    if (Array.isArray(normalizedInput) && normalizedInput.length > 0) {
      return normalizedInput.map((entry) => ({
        role: entry.role || 'input',
        text: entry.text || ''
      }));
    }
    if (typeof event?.payload?.request_body?.instructions === 'string' && event.payload.request_body.instructions.trim()) {
      return [
        { role: 'instructions', text: String(event.payload.request_body.instructions) },
        ...(typeof event?.payload?.input_preview === 'string' && event.payload.input_preview.trim()
          ? [{ role: 'input', text: String(event.payload.input_preview) }]
          : [])
      ];
    }
    if (typeof event?.payload?.input_preview === 'string' && event.payload.input_preview.trim()) {
      return [{ role: 'input', text: String(event.payload.input_preview) }];
    }
  }

  if (event?.type === 'model.response.message' && typeof event?.payload?.text === 'string' && event.payload.text.trim()) {
    return [{ role: 'assistant', text: String(event.payload.text) }];
  }

  if (event?.type === 'model.response.delta' && typeof event?.payload?.delta === 'string' && event.payload.delta.trim()) {
    return [{ role: 'delta', text: String(event.payload.delta) }];
  }

  if (typeof event?.item?.text === 'string' && event.item.text.trim()) {
    return [{ role: 'assistant', text: event.item.text }];
  }

  return [];
}

function renderInspectorFacts(facts) {
  if (!facts.length) {
    els.eventFacts.innerHTML = '<div class="fact-empty">No structured summary.</div>';
    return;
  }

  els.eventFacts.innerHTML = facts
    .map(
      (fact) => `
        <div class="fact-row">
          <div class="fact-label">${escapeHtml(fact.label)}</div>
          <div class="fact-value">${escapeHtml(fact.value)}</div>
        </div>
      `
    )
    .join('');
}

function renderInspectorMessages(messages) {
  if (!messages.length) {
    els.eventMessages.innerHTML = '<div class="empty-hint">当前事件没有结构化 message body。</div>';
    return;
  }

  els.eventMessages.innerHTML = messages
    .map(
      (entry) => `
        <article class="message-card">
          <span class="message-role">${escapeHtml(entry.role || 'unknown')}</span>
          <div class="message-text">${escapeHtml(entry.text || '')}</div>
        </article>
      `
    )
    .join('');
}

function runEventsFor(event) {
  if (!event?.runId) {
    return [];
  }
  return state.events
    .filter((entry) => entry.runId === event.runId)
    .slice()
    .sort((left, right) => Number(left.seq || 0) - Number(right.seq || 0));
}

function findRunRequestContext(event) {
  const runEvents = runEventsFor(event);
  const modelRequests = runEvents.filter((entry) => entry.type === 'model.request');
  return {
    sessionRequest: runEvents.find((entry) => entry.type === 'session.request') || null,
    modelRequest:
      event?.type === 'model.request'
        ? event
        : modelRequests.at(-1) ||
          runEvents.find((entry) => entry.type === 'network.request' && entry.message_body) ||
          null,
    modelRequests
  };
}

function requestCard(label, value, tone = '') {
  if (value == null || value === '') {
    return '';
  }
  return `
    <article class="request-mini-card ${tone}">
      <div class="request-mini-label">${escapeHtml(label)}</div>
      <div class="request-mini-value">${escapeHtml(String(value))}</div>
    </article>
  `;
}

function renderRequestOverview(event, detailLookup = new Map()) {
  if (!event) {
    els.requestOverview.innerHTML = '<div class="empty-hint">请选择左侧事件。</div>';
    return;
  }

  const { sessionRequest, modelRequest, modelRequests } = findRunRequestContext(event);
  const requestDetailKey = `run-${event.runId}-request-detail`;
  const attachments = Array.isArray(sessionRequest?.payload?.attachments) ? sessionRequest.payload.attachments : [];
  const conversation = sessionRequest?.payload?.conversation || null;
  const originalTask = String(sessionRequest?.payload?.task || '').trim();
  const resolvedTask = String(sessionRequest?.payload?.resolved_task || originalTask).trim();
  const messageCount =
    modelRequest?.message_body?.message_count ??
    (Array.isArray(modelRequest?.payload?.normalized_messages) ? modelRequest.payload.normalized_messages.length : null);
  const toolCount = modelRequest?.payload?.tool_count ?? null;
  const rawInputCount = Number.isFinite(modelRequest?.payload?.raw_input_count) ? modelRequest.payload.raw_input_count : null;
  const modelName = modelRequest?.payload?.model || sessionRequest?.payload?.model || '-';
  const mode = sessionRequest?.payload?.mode || (event?.category === 'request' ? 'request' : '-');
  const gateway = modelRequest?.payload?.gateway_url || modelRequest?.url || sessionRequest?.payload?.injected_base_urls?.chatgpt_base_url || '';
  const requestPhase = modelRequest?.payload?.request_phase || 'initial';
  const previousResponseId = modelRequest?.payload?.previous_response_id || null;
  const contextMode = modelRequest?.payload?.context_mode || '';
  const protocolNote = modelRequest?.payload?.protocol_note || '';
  const protocolFamily = modelRequest?.payload?.protocol_family || '';
  const transport = modelRequest?.payload?.transport || '';
  const inputItemTypes = Array.isArray(modelRequest?.payload?.input_item_types) ? modelRequest.payload.input_item_types : [];
  const toolContextCount = Number.isFinite(modelRequest?.payload?.tool_context_count) ? modelRequest.payload.tool_context_count : null;

  detailLookup.set(requestDetailKey, {
    title: `request detail · run ${event.runId}`,
    meta: modelName && modelName !== '-' ? `model ${modelName}` : 'session request + model request',
    rootLabel: 'request',
    value: {
      session_request: sessionRequest,
      model_request: modelRequest,
      model_request_chain: modelRequests,
      model_message_body: modelRequest?.message_body || null,
      normalized_model_messages: modelRequest?.payload?.normalized_messages || [],
      normalized_request: modelRequest?.payload?.normalized_request || null,
      attachments,
      conversation
    }
  });

  const cards = [
    requestCard('mode', mode, 'tone-neutral'),
    requestCard('protocol', protocolFamily || '-', 'tone-neutral'),
    requestCard('transport', transport || '-', 'tone-neutral'),
    requestCard('model', modelName, 'tone-request'),
    requestCard('phase', requestPhase, requestPhase === 'continuation' ? 'tone-tool' : 'tone-request'),
    requestCard('request passes', modelRequests.length || 0, 'tone-neutral'),
    requestCard('context mode', contextMode || '-', 'tone-neutral'),
    requestCard('previous response', previousResponseId || '-', previousResponseId ? 'tone-tool' : 'tone-neutral'),
    requestCard('messages', messageCount, 'tone-neutral'),
    requestCard('raw input', rawInputCount, 'tone-neutral'),
    requestCard('input item types', inputItemTypes.length ? inputItemTypes.join(', ') : '-', 'tone-neutral'),
    requestCard('tool context', toolContextCount, 'tone-tool'),
    requestCard('tools', toolCount, 'tone-tool'),
    requestCard('attachments', attachments.length, 'tone-neutral'),
    requestCard('thread turns', conversation?.turns?.length ?? 0, 'tone-neutral'),
    requestCard('compacted', conversation?.compacted_turn_count ?? 0, 'tone-neutral'),
    requestCard('cwd', sessionRequest?.payload?.cwd || '-', 'tone-neutral'),
    requestCard('gateway', gateway ? shortUrl(gateway) : '-', 'tone-neutral')
  ]
    .filter(Boolean)
    .join('');

  const promptCards = [];
  if (originalTask) {
    promptCards.push(`
      <article class="prompt-card">
        <div class="prompt-card-head">
          <span class="prompt-card-label">original prompt</span>
        </div>
        <div class="prompt-card-body">${escapeHtml(originalTask)}</div>
      </article>
    `);
  }
  if (resolvedTask && resolvedTask !== originalTask) {
    promptCards.push(`
      <article class="prompt-card">
        <div class="prompt-card-head">
          <span class="prompt-card-label">resolved prompt sent to codex</span>
        </div>
        <div class="prompt-card-body">${escapeHtml(resolvedTask)}</div>
      </article>
    `);
  }
  if (conversation?.compacted_summary) {
    promptCards.push(`
      <article class="prompt-card">
        <div class="prompt-card-head">
          <span class="prompt-card-label">compacted thread memory</span>
        </div>
        <div class="prompt-card-body">${escapeHtml(truncateText(conversation.compacted_summary, 1400))}</div>
      </article>
    `);
  }
  if (protocolNote) {
    promptCards.push(`
      <article class="prompt-card">
        <div class="prompt-card-head">
          <span class="prompt-card-label">request protocol note</span>
        </div>
        <div class="prompt-card-body">${escapeHtml(protocolNote)}</div>
      </article>
    `);
  }

  const attachmentCards = attachments.length
    ? attachments
        .map(
          (attachment) => `
            <article class="request-attachment-card">
              <div class="request-attachment-top">
                <span class="request-attachment-kind">${escapeHtml(attachmentKindLabel(attachment))}</span>
                <span class="request-attachment-meta">${escapeHtml(attachmentMetaLine(attachment))}</span>
              </div>
              <div class="request-attachment-name">${escapeHtml(
                attachment.original_name || attachment.name || 'attachment'
              )}</div>
              <div class="request-attachment-path">${escapeHtml(attachmentSummary(attachment))}</div>
            </article>
          `
        )
        .join('')
    : '<div class="empty-hint">当前请求没有附带图片或文件。</div>';

  els.requestOverview.innerHTML = `
    <div class="detail-action-row">
      <button type="button" class="ghost mini detail-open" data-detail-key="${requestDetailKey}">open request json</button>
    </div>
    <div class="request-card-grid">${cards || '<div class="empty-hint">暂无结构化 request 信息。</div>'}</div>
    <div class="prompt-stack">${promptCards.join('') || '<div class="empty-hint">没有可展示的 prompt 文本。</div>'}</div>
    <div class="request-attachments-block">
      <div class="section-subtitle">attachments</div>
      <div class="request-attachments-grid">${attachmentCards}</div>
    </div>
  `;
}

function extractToolCommandText(item) {
  if (!item || typeof item !== 'object') {
    return '';
  }
  for (const key of ['command', 'command_line', 'shell_command', 'input', 'text', 'query', 'search_query', 'name']) {
    if (typeof item[key] === 'string' && item[key].trim()) {
      return item[key];
    }
  }
  if (Array.isArray(item.queries) && item.queries.length > 0) {
    return item.queries.map((entry) => extractReadableMessage(entry)).filter(Boolean).join('\n');
  }
  if (item.arguments && typeof item.arguments === 'object') {
    const text = extractReadableMessage(item.arguments);
    if (text) {
      return text;
    }
  }
  const summary = extractReadableMessage(item);
  if (summary) {
    return summary;
  }
  return '';
}

function extractToolResultText(item) {
  if (!item || typeof item !== 'object') {
    return '';
  }
  for (const key of ['output', 'stdout', 'stderr', 'result', 'results', 'response', 'text']) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) {
      return value;
    }
    if (Array.isArray(value) || (value && typeof value === 'object')) {
      const text = extractReadableMessage(value);
      if (text) {
        return text;
      }
    }
  }
  return extractReadableMessage(item);
}

function formatToolResponseValue(value, depth = 0) {
  if (value == null || depth > 4) {
    return '';
  }

  if (typeof value === 'string') {
    return value.trim();
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (Array.isArray(value)) {
    return value
      .map((entry, index) => {
        const text = formatToolResponseValue(entry, depth + 1);
        if (!text) {
          return '';
        }
        return Array.isArray(entry) || (entry && typeof entry === 'object')
          ? `[${index + 1}] ${text}`
          : text;
      })
      .filter(Boolean)
      .join('\n\n')
      .trim();
  }

  if (typeof value === 'object') {
    const title = formatToolResponseValue(value.title ?? value.name ?? value.label ?? '', depth + 1);
    const location = formatToolResponseValue(
      value.url ?? value.href ?? value.link ?? value.source_url ?? value.path ?? '',
      depth + 1
    );
    const body = formatToolResponseValue(
      value.text ??
        value.snippet ??
        value.excerpt ??
        value.description ??
        value.summary ??
        value.message ??
        value.output_text ??
        value.content ??
        value.value ??
        '',
      depth + 1
    );

    const lines = [];
    if (title) {
      lines.push(title);
    }
    if (location && location !== title) {
      lines.push(location);
    }
    if (body && body !== title && body !== location) {
      lines.push(body);
    }

    if (lines.length > 0) {
      return lines.join('\n').trim();
    }

    for (const key of ['stdout', 'stderr', 'output', 'result', 'results', 'response', 'content', 'data']) {
      if (!(key in value)) {
        continue;
      }
      const text = formatToolResponseValue(value[key], depth + 1);
      if (text) {
        return text;
      }
    }

    const fallback = extractReadableMessage(value);
    if (fallback) {
      return fallback;
    }

    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return '';
    }
  }

  return '';
}

function buildToolResponseSections(item, status = '') {
  const sections = [];
  const push = (label, value) => {
    const text = formatToolResponseValue(value);
    if (!text) {
      return;
    }
    if (sections.some((entry) => entry.label === label && entry.text === text)) {
      return;
    }
    sections.push({ label, text });
  };

  if (item && typeof item === 'object') {
    push('results', item.results);
    push('response', item.response);
    push('result', item.result);
    push('output', item.output);
    push('stdout', item.stdout);
    push('stderr', item.stderr);
    push('content', item.content);
    push('text', item.text);
    push('data', item.data);
  }

  if (!sections.length && item) {
    push('payload', item);
  }

  if (!sections.length && status === 'running') {
    sections.push({ label: 'status', text: 'Waiting for tool response...' });
  }

  return sections;
}

function toolCallPayload(tool) {
  return tool?.callEvent?.item || tool?.callEvent?.payload?.item || null;
}

function toolResponsePayload(tool) {
  return (
    tool?.resultEvent?.item ||
    tool?.resultEvent?.payload?.item ||
    tool?.completedEvent?.item ||
    tool?.completedEvent?.payload?.item ||
    null
  );
}

function summarizeToolCallText(tool) {
  const payload = toolCallPayload(tool);
  const text = extractToolCommandText(payload);
  if (text) {
    return text;
  }
  if (tool?.command) {
    return String(tool.command);
  }
  if (payload) {
    return summarizePreview(payload);
  }
  return 'No structured tool call captured.';
}

function summarizeToolResponseText(tool, status = '') {
  if (tool?.result) {
    return String(tool.result);
  }

  const payload = toolResponsePayload(tool);
  const sections = buildToolResponseSections(payload, status);
  if (sections.length) {
    return sections
      .map((entry) => `${entry.label}: ${truncateText(entry.text, 320)}`)
      .join('\n');
  }
  const text = extractToolResultText(payload);
  if (text) {
    return text;
  }
  if (payload) {
    return summarizePreview(payload);
  }
  if (status === 'running') {
    return 'Waiting for tool response...';
  }
  return 'No structured tool response captured.';
}

function extractReadableMessage(value) {
  if (value == null) {
    return '';
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  if (Array.isArray(value)) {
    return value.map((entry) => extractReadableMessage(entry)).filter(Boolean).join('\n').trim();
  }
  if (typeof value === 'object') {
    for (const key of ['text', 'message', 'content', 'output_text', 'summary']) {
      const text = extractReadableMessage(value[key]);
      if (text) {
        return text;
      }
    }
  }
  return '';
}

function isGenericAssistantPlaceholder(text) {
  const value = String(text || '').trim();
  if (!value) {
    return true;
  }
  return (
    /^model response completed(?:\s*->.*)?$/i.test(value) ||
    /^assistant message$/i.test(value) ||
    /^agent message$/i.test(value) ||
    /^model message$/i.test(value)
  );
}

function extractAssistantEventText(entry) {
  if (!entry || typeof entry !== 'object') {
    return '';
  }

  const candidates = [
    entry.payload?.text,
    entry.item?.text,
    entry.item?.content,
    entry.item?.message,
    entry.payload?.message,
    entry.payload?.item,
    entry.payload?.response?.message,
    entry.payload?.response?.output,
    entry.payload?.response?.content,
    entry.payload?.response
  ];

  for (const candidate of candidates) {
    const text = extractReadableMessage(candidate);
    if (text && !isGenericAssistantPlaceholder(text)) {
      return text;
    }
  }

  const fallback = String(entry.summary || '').trim();
  return isGenericAssistantPlaceholder(fallback) ? '' : fallback;
}

function prettyToolKind(value) {
  const text = String(value || '').trim();
  if (!text) {
    return 'tool';
  }
  return text.replace(/_/g, ' ');
}

function summarizeToolChain(round) {
  const kinds = (Array.isArray(round?.tools) ? round.tools : [])
    .map((tool) => prettyToolKind(tool.kind || tool.itemType || 'tool'))
    .filter(Boolean);
  return kinds.join(' -> ');
}

function computeToolStatus(tool) {
  const raw = String(tool?.status || '').trim().toLowerCase();
  if (raw.includes('error') || raw.includes('failed')) {
    return 'error';
  }
  if (raw.includes('running') || raw.includes('in_progress') || raw.includes('pending')) {
    return 'running';
  }
  if (tool?.completedEvent || raw.includes('completed') || raw.includes('done') || raw.includes('success')) {
    return 'completed';
  }
  if (tool?.startedEvent) {
    return 'running';
  }
  return raw || 'completed';
}

function toolStatusToneClass(status) {
  if (status === 'error') {
    return 'tone-error';
  }
  if (status === 'running') {
    return 'tone-request';
  }
  return 'tone-tool';
}

function buildToolMeta(tool, entry, item) {
  return [
    tool.kind ? `type ${tool.kind}` : entry?.payload?.item_type ? `type ${entry.payload.item_type}` : '',
    tool.status ? `status ${tool.status}` : item?.status ? `status ${item.status}` : ''
  ].filter(Boolean);
}

function createFlowRound(index) {
  return {
    index,
    request: null,
    requests: [],
    tools: [],
    response: null
  };
}

function ensureFlowRound(rounds, currentRoundRef) {
  if (currentRoundRef.current) {
    return currentRoundRef.current;
  }
  const round = createFlowRound(rounds.length + 1);
  rounds.push(round);
  currentRoundRef.current = round;
  return round;
}

function appendUniqueText(list, value) {
  const text = String(value || '').trim();
  if (!text) {
    return list;
  }
  if (!Array.isArray(list)) {
    return [text];
  }
  if (list[list.length - 1] === text || list.includes(text)) {
    return list;
  }
  return [...list, text];
}

function buildResponseFlow(event) {
  const runEvents = runEventsFor(event);
  if (!runEvents.length) {
    return [];
  }

  const sessionRequestEvent = runEvents.find((entry) => entry.type === 'session.request') || null;
  const rounds = [];
  const currentRoundRef = { current: null };
  const toolBlocks = new Map();

  for (const entry of runEvents) {
    if (entry.type === 'model.request') {
      const phase = entry?.payload?.request_phase || (entry?.payload?.previous_response_id ? 'continuation' : 'initial');
      const isContinuation = phase === 'continuation' || Boolean(entry?.payload?.previous_response_id);
      const currentIsSetupOnly =
        currentRoundRef.current &&
        Array.isArray(currentRoundRef.current.requests) &&
        currentRoundRef.current.requests.length > 0 &&
        currentRoundRef.current.requests.every((requestPass) => requestPass.phase === 'setup') &&
        !currentRoundRef.current.tools.length &&
        !currentRoundRef.current.response;
      const shouldReuseRound = isContinuation || currentIsSetupOnly;
      const round = shouldReuseRound ? ensureFlowRound(rounds, currentRoundRef) : createFlowRound(rounds.length + 1);
      const requestPass = {
        eventId: entry.id,
        summary: entry.payload?.input_preview || entry.summary || 'Model request',
        meta: [
          phase ? `phase ${phase}` : '',
          entry.payload?.model ? `model ${entry.payload.model}` : '',
          Number.isFinite(entry?.message_body?.message_count) ? `messages ${entry.message_body.message_count}` : '',
          Number.isFinite(entry.payload?.tool_count) ? `tools ${entry.payload.tool_count}` : '',
          entry.payload?.previous_response_id ? `prev ${entry.payload.previous_response_id}` : '',
          Number.isFinite(entry.payload?.tool_context_count) && entry.payload.tool_context_count > 0
            ? `tool ctx ${entry.payload.tool_context_count}`
            : '',
          Number.isFinite(entry.payload?.input_item_count) ? `input items ${entry.payload.input_item_count}` : ''
        ].filter(Boolean),
        event: entry,
        sessionEvent: rounds.length === 0 && !isContinuation ? sessionRequestEvent : null,
        phase,
        previousResponseId: entry.payload?.previous_response_id || null,
        contextMode: entry.payload?.context_mode || '',
        protocolNote: entry.payload?.protocol_note || '',
        inputItems: Array.isArray(entry.payload?.input_items) ? entry.payload.input_items : []
      };
      round.request = round.request || requestPass;
      round.requests = [...(Array.isArray(round.requests) ? round.requests : []), requestPass];
      if (!shouldReuseRound) {
        rounds.push(round);
      }
      currentRoundRef.current = round;
      continue;
    }

    if (entry.type === 'model.response.message') {
      const round = ensureFlowRound(rounds, currentRoundRef);
      const text = extractAssistantEventText(entry);
      const response = round.response || {
        eventId: entry.id,
        tone: 'response',
        texts: [],
        meta: [],
        messageEvents: [],
        completedEvent: null,
        errorEvent: null
      };
      response.texts = appendUniqueText(response.texts, text);
      response.meta = [
        ...new Set([
          ...(response.meta || []),
          ...(entry.payload?.response_id ? [`response ${entry.payload.response_id}`] : [])
        ])
      ];
      response.messageEvents = [...(response.messageEvents || []), entry];
      round.response = response;
      continue;
    }

    if (entry.category === 'response' && entry.item?.type === 'agent_message') {
      const round = ensureFlowRound(rounds, currentRoundRef);
      const text = extractAssistantEventText(entry);
      const response = round.response || {
        eventId: entry.id,
        tone: 'response',
        texts: [],
        meta: [],
        messageEvents: [],
        completedEvent: null,
        errorEvent: null
      };
      response.texts = appendUniqueText(response.texts, text);
      response.meta = [
        ...new Set([
          ...(response.meta || []),
          ...(entry.item?.status ? [`status ${entry.item.status}`] : [])
        ])
      ];
      response.messageEvents = [...(response.messageEvents || []), entry];
      round.response = response;
      continue;
    }

    if (
      (entry.category === 'tool' && isToolLikeItemType(entry.item?.type)) ||
      entry.type === 'model.tool_call'
    ) {
      const round = ensureFlowRound(rounds, currentRoundRef);
      const toolItem = entry.item || entry.payload?.item || null;
      const toolId = toolItem?.id || entry.payload?.item_id || entry.id;
      const toolKind = String(toolItem?.type || entry.payload?.item_type || 'tool').trim();
      if (entry.type === 'item.started') {
        const tool = {
          id: toolId,
          eventId: entry.id,
          kind: toolKind,
          status: String(toolItem?.status || 'running'),
          command: extractToolCommandText(toolItem) || entry.summary || 'Tool call started',
          meta: buildToolMeta({ kind: toolKind, status: String(toolItem?.status || 'running') }, entry, toolItem),
          result: '',
          startedEvent: entry,
          completedEvent: null,
          callEvent: entry,
          resultEvent: null
        };
        round.tools.push(tool);
        toolBlocks.set(toolId, tool);
        continue;
      }

      if (entry.type === 'item.completed' || entry.type === 'model.tool_call') {
        const tool = toolBlocks.get(toolId);
        const result = extractToolResultText(toolItem);
        if (tool) {
          tool.kind = tool.kind || toolKind;
          tool.status = String(toolItem?.status || tool.status || 'completed');
          tool.command = tool.command || extractToolCommandText(toolItem) || entry.summary || 'Tool result';
          tool.meta = [
            ...new Set([
              ...(tool.meta || []),
              ...buildToolMeta({ kind: tool.kind, status: tool.status }, entry, toolItem)
            ].filter(Boolean))
          ];
          tool.completedEvent = entry;
          tool.callEvent = tool.callEvent || entry;
          tool.resultEvent = entry;
          if (result) {
            tool.result = result;
          }
        } else {
          round.tools.push({
            id: toolId,
            eventId: entry.id,
            kind: toolKind,
            status: String(toolItem?.status || 'completed'),
            command: extractToolCommandText(toolItem) || entry.summary || 'Tool result',
            meta: buildToolMeta({ kind: toolKind, status: String(toolItem?.status || 'completed') }, entry, toolItem),
            result,
            startedEvent: entry.type === 'model.tool_call' ? entry : null,
            completedEvent: entry,
            callEvent: entry,
            resultEvent: entry
          });
        }
        continue;
      }
    }

    if (entry.type === 'model.response.completed') {
      const round = ensureFlowRound(rounds, currentRoundRef);
      const response = round.response || {
        eventId: entry.id,
        tone: 'response',
        texts: [],
        meta: [],
        messageEvents: [],
        completedEvent: null,
        errorEvent: null
      };
      const usageBits = [];
      if (entry.usage) {
        usageBits.push(`in ${formatNumber(entry.usage.input_tokens)}`);
        usageBits.push(`cached ${formatNumber(entry.usage.cached_input_tokens)}`);
        usageBits.push(`out ${formatNumber(entry.usage.output_tokens)}`);
      }
      if (!response.texts?.length) {
        response.texts = appendUniqueText(response.texts, extractAssistantEventText(entry));
      }
      response.meta = [
        ...new Set([
          ...(response.meta || []),
          ...(entry.payload?.status ? [String(entry.payload.status)] : []),
          ...usageBits
        ])
      ];
      response.completedEvent = entry;
      round.response = response;
      continue;
    }

    if (entry.type === 'model.response.error') {
      const round = ensureFlowRound(rounds, currentRoundRef);
      round.response = {
        eventId: entry.id,
        tone: 'error',
        texts: appendUniqueText([], entry.summary || 'Model response error'),
        meta: ['error'],
        messageEvents: [],
        completedEvent: null,
        errorEvent: entry
      };
    }
  }

  return rounds.filter((round) => round.request || round.requests?.length || round.response || round.tools.length > 0);
}

function renderResponseFlow(event, detailLookup = new Map()) {
  if (!event) {
    els.responseFlow.innerHTML = '<div class="empty-hint">当前还没有可展示的 response flow。</div>';
    return;
  }

  const rounds = buildResponseFlow(event);
  if (!rounds.length) {
    els.responseFlow.innerHTML = '<div class="empty-hint">当前 run 里还没有形成可读的 response/tool flow。</div>';
    return;
  }

  els.responseFlow.innerHTML = rounds
    .map((round) => {
      const toolChainSummary = summarizeToolChain(round);
      const requestPasses = Array.isArray(round.requests) && round.requests.length ? round.requests : round.request ? [round.request] : [];
      const roundSummary = [
        requestPasses.length ? `${requestPasses.length} request pass(es)` : 'request missing',
        round.tools.length ? `${round.tools.length} tool step(s)` : 'no tools',
        round.response?.tone === 'error'
          ? 'response error'
          : round.response
            ? 'response ready'
            : 'response pending'
      ];

      const request = requestPasses.length
        ? `
            <section class="round-stage stage-request">
              <div class="round-stage-top">
                <span class="round-stage-label">request</span>
                <div class="stage-action-row">
                  <span class="round-stage-tone tone-request">${requestPasses.length > 1 ? 'request chain' : 'prompt sent to model'}</span>
                  <button
                    type="button"
                    class="ghost mini detail-open"
                    data-detail-key="round-${round.index}-request"
                  >
                    open full
                  </button>
                </div>
              </div>
              <div class="request-pass-list">
                ${requestPasses
                  .map((requestPass, requestIndex) => {
                    const detailKey = `round-${round.index}-request-${requestIndex + 1}`;
                    detailLookup.set(detailKey, {
                      title: `request detail · round ${round.index} / pass ${requestIndex + 1}`,
                      meta: requestPass.summary || `request pass ${requestIndex + 1}`,
                      rootLabel: 'request_pass',
                      value: {
                        session_request: requestPass.sessionEvent,
                        model_request: requestPass.event,
                        request_body: requestPass.event?.payload?.request_body || null,
                        normalized_request: requestPass.event?.payload?.normalized_request || null,
                        normalized_messages: requestPass.event?.payload?.normalized_messages || [],
                        previous_response_id: requestPass.previousResponseId || null,
                        context_mode: requestPass.contextMode || null,
                        protocol_note: requestPass.protocolNote || null,
                        input_items: requestPass.inputItems || []
                      }
                    });
                    return `
                      <article class="request-pass-card ${requestPass.phase === 'continuation' ? 'is-continuation' : 'is-initial'}">
                        <div class="request-pass-top">
                          <div class="request-pass-head">
                            <span class="request-pass-index">pass ${requestIndex + 1}</span>
                            <span class="round-stage-tone ${requestPass.phase === 'continuation' ? 'tone-tool' : 'tone-request'}">
                              ${escapeHtml(requestPass.phase || 'initial')}
                            </span>
                          </div>
                          <button
                            type="button"
                            class="ghost mini detail-open"
                            data-detail-key="${detailKey}"
                          >
                            open pass
                          </button>
                        </div>
                        <div class="round-stage-body">${escapeHtml(truncateText(requestPass.summary || '', 1200))}</div>
                        ${
                          requestPass.meta?.length
                            ? `<div class="flow-meta">${requestPass.meta
                                .map((item) => `<span class="flow-chip chip-request">${escapeHtml(item)}</span>`)
                                .join('')}</div>`
                            : ''
                        }
                        ${
                          requestPass.protocolNote
                            ? `<div class="request-pass-note">${escapeHtml(requestPass.protocolNote)}</div>`
                            : ''
                        }
                      </article>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `
        : '';

      if (requestPasses.length) {
        detailLookup.set(`round-${round.index}-request`, {
          title: `request detail · round ${round.index}`,
          meta: requestPasses.length > 1 ? `${requestPasses.length} request passes` : requestPasses[0]?.summary || 'model request',
          rootLabel: 'request',
          value: {
            session_request: requestPasses[0]?.sessionEvent || null,
            request_passes: requestPasses.map((requestPass) => ({
              event: requestPass.event,
              request_body: requestPass.event?.payload?.request_body || null,
              normalized_request: requestPass.event?.payload?.normalized_request || null,
              normalized_messages: requestPass.event?.payload?.normalized_messages || [],
              previous_response_id: requestPass.previousResponseId || null,
              context_mode: requestPass.contextMode || null,
              protocol_note: requestPass.protocolNote || null,
              input_items: requestPass.inputItems || []
            }))
          }
        });
      }

      const toolStepsMarkup = round.tools
        .map((tool, index) => {
          const toolDetailKey = `round-${round.index}-tool-${index + 1}`;
          const toolResultKey = `${toolDetailKey}-result`;
          const toolStatus = computeToolStatus(tool);
          const toolKind = prettyToolKind(tool.kind || tool.itemType || 'tool');
          const callPayload = toolCallPayload(tool);
          const responsePayload = toolResponsePayload(tool);
          const responseSections = buildToolResponseSections(responsePayload, toolStatus);
          const callSummary = summarizeToolCallText(tool);
          const responseSummary = summarizeToolResponseText(tool, toolStatus);
          const timing = computeToolTiming(tool);
          const toolMeta = tool.meta?.length
            ? `<div class="flow-meta">${tool.meta
                .map((item) => `<span class="flow-chip chip-tool">${escapeHtml(item)}</span>`)
                .join('')}</div>`
            : '';
          detailLookup.set(toolDetailKey, {
            title: `tool call detail · round ${round.index} / tool ${index + 1}`,
            meta: tool.command || 'tool call',
            rootLabel: 'tool_call',
            value: {
              kind: tool.kind || null,
              status: tool.status || null,
              command: tool.command || '',
              summary: callSummary || toolKind,
              call_payload: callPayload,
              started_at: timing.startedAt,
              completed_at: timing.completedAt,
              duration_ms: timing.durationMs,
              call_event: tool.callEvent || null,
              started_event: tool.startedEvent,
              completed_event: tool.completedEvent
            }
          });
          detailLookup.set(toolResultKey, {
            title: `tool response · round ${round.index} / tool ${index + 1}`,
            meta: tool.command || 'tool response',
            rootLabel: 'tool_response',
            value: {
              kind: tool.kind || null,
              status: tool.status || null,
              command: tool.command || '',
              response_text: responseSummary,
              response_payload: responsePayload,
              response_sections: responseSections,
              started_at: timing.startedAt,
              completed_at: timing.completedAt,
              duration_ms: timing.durationMs,
              result_event: tool.resultEvent || tool.completedEvent || null,
              completed_event: tool.completedEvent
            }
          });
          const responseSectionMarkup = responseSections.length
            ? `
                <div class="tool-response-sections">
                  ${responseSections
                    .map(
                      (section) => `
                        <section class="tool-response-section">
                          <div class="tool-response-section-label">${escapeHtml(section.label)}</div>
                          <div class="tool-result-body">${escapeHtml(truncateText(section.text, 1200))}</div>
                        </section>
                      `
                    )
                    .join('')}
                </div>
              `
            : `<div class="tool-result-body">${escapeHtml(truncateText(responseSummary, 900))}</div>`;
          const timingSummary = [
            timing.startedAt ? `start ${eventTime(timing.startedAt)}` : '',
            timing.completedAt ? `end ${eventTime(timing.completedAt)}` : '',
            timing.durationText ? `duration ${timing.durationText}` : ''
          ]
            .filter(Boolean)
            .join(' · ');
          const toolResponse = `
              <div class="tool-result-box ${toolStatus === 'running' && !responsePayload && !tool.result ? 'empty' : ''}">
                <div class="tool-result-top">
                  <div class="tool-result-label">tool response</div>
                  <div class="stage-action-row">
                    <button type="button" class="ghost mini detail-open" data-detail-key="${toolDetailKey}">
                      open call
                    </button>
                    <button type="button" class="ghost mini tool-result-open detail-open" data-detail-key="${toolResultKey}">
                      open response
                    </button>
                  </div>
                </div>
                ${responseSectionMarkup}
              </div>
            `;
          return `
            <div class="tool-step-wrapper">
              <article class="tool-call-card tool-step-card status-${escapeHtml(toolStatus)}">
                <div class="tool-call-top">
                  <div class="tool-step-head">
                    <span class="tool-call-index">step ${index + 1}</span>
                    <span class="tool-step-kind">${escapeHtml(toolKind)}</span>
                    <span class="round-stage-tone ${toolStatusToneClass(toolStatus)}">${escapeHtml(toolStatus)}</span>
                    ${timing.durationText ? `<span class="tool-step-duration">${escapeHtml(timing.durationText)}</span>` : ''}
                  </div>
                  <div class="stage-action-row">
                    <button type="button" class="ghost mini detail-open" data-detail-key="${toolDetailKey}">
                      open full
                    </button>
                  </div>
                </div>
                ${timingSummary ? `<div class="tool-step-timing">${escapeHtml(timingSummary)}</div>` : ''}
                <div class="tool-step-section">
                  <div class="tool-step-label">tool call</div>
                  <div class="tool-call-command">${escapeHtml(truncateText(callSummary, 720))}</div>
                </div>
                ${toolMeta}
                ${toolResponse}
              </article>
              ${
                index < round.tools.length - 1
                  ? `
                      <div class="tool-step-arrow" aria-hidden="true">
                        <span class="tool-step-arrow-mark">↓</span>
                      </div>
                    `
                  : ''
              }
            </div>
          `;
        })
        .join('');

      const responseTone = round.response?.tone || 'response';
      const responseText = round.response?.texts?.join('\n\n').trim() || '';
      const hasResponseChain = Boolean(round.response || round.tools.length);
      const response = hasResponseChain
        ? `
            <section class="round-stage stage-${escapeHtml(responseTone)}">
              <div class="round-stage-top">
                <span class="round-stage-label">response</span>
                <div class="stage-action-row">
                  <span class="round-stage-tone ${responseTone === 'error' ? 'tone-error' : 'tone-response'}">
                    ${responseTone === 'error' ? 'error' : round.tools.length ? 'model response chain' : 'final assistant output'}
                  </span>
                  <button
                    type="button"
                    class="ghost mini detail-open"
                    data-detail-key="round-${round.index}-response"
                  >
                    open full
                  </button>
                </div>
              </div>
              ${
                round.tools.length
                  ? `
                      <div class="response-chain-block">
                        <div class="response-chain-head">
                          <span class="response-chain-label">tool steps inside this response</span>
                          <span class="round-stage-tone tone-tool">${round.tools.length} step(s)</span>
                        </div>
                        ${
                          toolChainSummary
                            ? `<div class="tool-chain-strip">${round.tools
                                .map(
                                  (tool, index) => `
                                    <span class="tool-chain-chip">${escapeHtml(`step ${index + 1}`)} · ${escapeHtml(
                                      prettyToolKind(tool.kind || tool.itemType || 'tool')
                                    )}</span>
                                  `
                                )
                                .join('')}</div>`
                            : ''
                        }
                        <div class="tool-call-list response-tool-list">${toolStepsMarkup}</div>
                      </div>
                    `
                  : ''
              }
              <div class="response-final-block">
                ${
                  round.tools.length
                    ? `
                        <div class="response-chain-continue" aria-hidden="true">
                          <span class="tool-step-arrow-mark">↓</span>
                        </div>
                      `
                    : ''
                }
                <div class="response-final-label">final response</div>
                <div class="round-stage-body">${escapeHtml(
                  truncateText(responseText || (round.tools.length ? 'Waiting for final assistant output.' : 'No final response text.'), 1800)
                )}</div>
              </div>
              ${
                round.response?.meta?.length
                  ? `<div class="flow-meta">${round.response.meta
                      .map((item) => `<span class="flow-chip ${responseTone === 'error' ? 'chip-error' : 'chip-response'}">${escapeHtml(item)}</span>`)
                      .join('')}</div>`
                  : ''
              }
            </section>
          `
        : `
            <section class="round-stage stage-response muted">
              <div class="round-stage-top">
                <span class="round-stage-label">response</span>
                <span class="round-stage-tone tone-response">pending</span>
              </div>
              <div class="empty-hint">这一轮还没有最终 response。</div>
            </section>
          `;

      if (hasResponseChain) {
        detailLookup.set(`round-${round.index}-response`, {
          title: `response detail · round ${round.index}`,
          meta: responseTone === 'error' ? 'response error' : round.tools.length ? 'response chain' : 'final response',
          rootLabel: 'response',
          value: {
            tone: responseTone,
            tool_steps: round.tools || [],
            texts: round.response?.texts || [],
            message_events: round.response?.messageEvents || [],
            completed_event: round.response?.completedEvent || null,
            error_event: round.response?.errorEvent || null
          }
        });
      }

      return `
        <details class="round-card" ${round.index === rounds.length ? 'open' : ''}>
          <summary class="round-card-summary">
            <div class="round-card-head">
              <div class="round-card-title">round ${escapeHtml(round.index)}</div>
              <div class="round-card-sub">${
                toolChainSummary
                  ? escapeHtml(`request -> ${toolChainSummary} -> final response`)
                  : 'final request / tool calls / final response'
              }</div>
            </div>
            <div class="round-card-meta">
              <span class="round-summary-pill summary-request">${escapeHtml(roundSummary[0])}</span>
              <span class="round-summary-pill summary-tool">${escapeHtml(roundSummary[1])}</span>
              <span class="round-summary-pill summary-response">${escapeHtml(roundSummary[2])}</span>
            </div>
          </summary>
          <div class="round-card-content">
            <div class="round-stage-grid">
              ${request}
              ${response}
            </div>
          </div>
        </details>
      `;
    })
    .join('');
}

function summarizeProtocolInputItems(inputItems = [], limit = 4) {
  return (Array.isArray(inputItems) ? inputItems : [])
    .slice(0, limit)
    .map(
      (item, index) => `
        <article class="protocol-input-card">
          <div class="protocol-input-top">
            <span class="protocol-input-index">item ${index + 1}</span>
            <span class="protocol-input-type">${escapeHtml(String(item?.type || 'unknown'))}</span>
            ${item?.call_id ? `<span class="protocol-input-call">${escapeHtml(String(item.call_id))}</span>` : ''}
          </div>
          <div class="protocol-input-body">${escapeHtml(truncateText(String(item?.summary || ''), 420))}</div>
        </article>
      `
    )
    .join('');
}

function renderProtocolRequestStep(requestPass, requestIndex, roundIndex) {
  const detailKey = `round-${roundIndex}-request-${requestIndex}`;
  const phase = String(requestPass?.phase || 'initial').trim();
  const title =
    phase === 'setup'
      ? 'setup request'
      : phase === 'continuation'
        ? 'continuation request'
        : requestIndex === 1
          ? 'raw request'
          : 'request';
  const chips = [
    requestPass?.event?.payload?.protocol_family ? String(requestPass.event.payload.protocol_family).replace(/_/g, ' ') : '',
    requestPass?.event?.payload?.transport ? `via ${requestPass.event.payload.transport}` : '',
    phase ? `phase ${phase}` : '',
    requestPass?.previousResponseId ? `prev ${requestPass.previousResponseId}` : '',
    requestPass?.contextMode ? requestPass.contextMode.replace(/_/g, ' ') : '',
    Array.isArray(requestPass?.inputItems) ? `${requestPass.inputItems.length} input item(s)` : ''
  ].filter(Boolean);
  const inputItemsMarkup = summarizeProtocolInputItems(requestPass?.inputItems || []);

  return `
    <article class="protocol-step tone-request ${phase === 'continuation' ? 'is-continuation' : ''}">
      <div class="protocol-step-top">
        <div class="protocol-step-head">
          <span class="protocol-step-label">${escapeHtml(title)}</span>
          <span class="protocol-step-title">${escapeHtml(truncateText(requestPass?.summary || 'Model request', 220))}</span>
        </div>
        <button type="button" class="ghost mini detail-open" data-detail-key="${detailKey}">open full</button>
      </div>
      ${
        chips.length
          ? `<div class="flow-meta">${chips.map((item) => `<span class="flow-chip chip-request">${escapeHtml(item)}</span>`).join('')}</div>`
          : ''
      }
      ${requestPass?.protocolNote ? `<div class="protocol-step-note">${escapeHtml(requestPass.protocolNote)}</div>` : ''}
      ${inputItemsMarkup ? `<div class="protocol-input-list">${inputItemsMarkup}</div>` : ''}
    </article>
  `;
}

function renderProtocolToolCallStep(tool, toolIndex, roundIndex) {
  const toolDetailKey = `round-${roundIndex}-tool-${toolIndex}`;
  const toolStatus = computeToolStatus(tool);
  const callSummary = summarizeToolCallText(tool);
  const timing = computeToolTiming(tool);
  const chips = [
    tool?.callEvent?.payload?.protocol_family ? String(tool.callEvent.payload.protocol_family).replace(/_/g, ' ') : '',
    prettyToolKind(tool.kind || tool.itemType || 'tool'),
    toolStatus,
    timing.durationText ? `duration ${timing.durationText}` : ''
  ].filter(Boolean);

  return `
    <article class="protocol-step tone-tool">
      <div class="protocol-step-top">
        <div class="protocol-step-head">
          <span class="protocol-step-label">tool call</span>
          <span class="protocol-step-title">${escapeHtml(`step ${toolIndex} · ${prettyToolKind(tool.kind || tool.itemType || 'tool')}`)}</span>
        </div>
        <button type="button" class="ghost mini detail-open" data-detail-key="${toolDetailKey}">open call</button>
      </div>
      <div class="flow-meta">${chips.map((item) => `<span class="flow-chip chip-tool">${escapeHtml(item)}</span>`).join('')}</div>
      <div class="protocol-step-body">${escapeHtml(truncateText(callSummary, 900))}</div>
    </article>
  `;
}

function renderProtocolToolResponseStep(tool, toolIndex, roundIndex) {
  const toolResultKey = `round-${roundIndex}-tool-${toolIndex}-result`;
  const toolStatus = computeToolStatus(tool);
  const responsePayload = toolResponsePayload(tool);
  const responseSections = buildToolResponseSections(responsePayload, toolStatus);
  const responseSummary = summarizeToolResponseText(tool, toolStatus);

  return `
    <article class="protocol-step tone-response">
      <div class="protocol-step-top">
        <div class="protocol-step-head">
          <span class="protocol-step-label">tool response</span>
          <span class="protocol-step-title">${escapeHtml(`step ${toolIndex} result`)}</span>
        </div>
        <button type="button" class="ghost mini detail-open" data-detail-key="${toolResultKey}">open response</button>
      </div>
      ${
        responseSections.length
          ? `<div class="protocol-section-list">
              ${responseSections
                .map(
                  (section) => `
                    <section class="protocol-section-card">
                      <div class="protocol-section-label">${escapeHtml(section.label)}</div>
                      <div class="protocol-step-body">${escapeHtml(truncateText(section.text, 900))}</div>
                    </section>
                  `
                )
                .join('')}
            </div>`
          : `<div class="protocol-step-body">${escapeHtml(truncateText(responseSummary, 900))}</div>`
      }
    </article>
  `;
}

function renderProtocolFinalResponseStep(roundIndex, round) {
  const detailKey = `round-${roundIndex}-response`;
  const responseTone = round.response?.tone || 'response';
  const responseText = round.response?.texts?.join('\n\n').trim() || '';
  const chips = Array.isArray(round.response?.meta) ? round.response.meta : [];

  return `
    <article class="protocol-step ${responseTone === 'error' ? 'tone-error' : 'tone-response'}">
      <div class="protocol-step-top">
        <div class="protocol-step-head">
          <span class="protocol-step-label">final response</span>
          <span class="protocol-step-title">${escapeHtml(responseTone === 'error' ? 'response error' : 'assistant output')}</span>
        </div>
        <button type="button" class="ghost mini detail-open" data-detail-key="${detailKey}">open full</button>
      </div>
      ${
        chips.length
          ? `<div class="flow-meta">${chips
              .map((item) => `<span class="flow-chip ${responseTone === 'error' ? 'chip-error' : 'chip-response'}">${escapeHtml(item)}</span>`)
              .join('')}</div>`
          : ''
      }
      <div class="protocol-step-body">${escapeHtml(truncateText(responseText || 'No final response text.', 1500))}</div>
    </article>
  `;
}

function renderProtocolFlow(event) {
  if (!event) {
    els.protocolFlow.innerHTML = '<div class="empty-hint">当前还没有可展示的 protocol chain。</div>';
    return;
  }

  const rounds = buildResponseFlow(event);
  if (!rounds.length) {
    els.protocolFlow.innerHTML = '<div class="empty-hint">当前 run 里还没有形成可展示的协议链。</div>';
    return;
  }

  els.protocolFlow.innerHTML = rounds
    .map((round) => {
      const requestPasses = Array.isArray(round.requests) && round.requests.length ? round.requests : round.request ? [round.request] : [];
      const decoratedPasses = requestPasses.map((requestPass, index) => ({ requestPass, index: index + 1 }));
      const setupPasses = decoratedPasses.filter((entry) => entry.requestPass?.phase === 'setup');
      const initialPasses = decoratedPasses.filter(
        (entry) => entry.requestPass?.phase !== 'setup' && entry.requestPass?.phase !== 'continuation'
      );
      const continuationPasses = decoratedPasses.filter((entry) => entry.requestPass?.phase === 'continuation');
      const steps = [];
      const pushStep = (markup) => {
        if (steps.length) {
          steps.push('<div class="protocol-arrow" aria-hidden="true"><span class="protocol-arrow-mark">↓</span></div>');
        }
        steps.push(markup);
      };

      for (const { requestPass, index } of [...setupPasses, ...initialPasses]) {
        pushStep(renderProtocolRequestStep(requestPass, index, round.index));
      }

      for (const [index, tool] of (Array.isArray(round.tools) ? round.tools : []).entries()) {
        pushStep(renderProtocolToolCallStep(tool, index + 1, round.index));
        pushStep(renderProtocolToolResponseStep(tool, index + 1, round.index));
      }

      for (const { requestPass, index } of continuationPasses) {
        pushStep(renderProtocolRequestStep(requestPass, index, round.index));
      }

      if (round.response) {
        pushStep(renderProtocolFinalResponseStep(round.index, round));
      }

      const summaryBits = [
        requestPasses.length ? `${requestPasses.length} request pass(es)` : '',
        round.tools.length ? `${round.tools.length} tool step(s)` : '',
        round.response ? 'final response captured' : 'response pending'
      ].filter(Boolean);

      return `
        <details class="protocol-round-card" ${round.index === rounds.length ? 'open' : ''}>
          <summary class="protocol-round-summary">
            <div class="protocol-round-head">
              <div class="protocol-round-title">round ${escapeHtml(round.index)}</div>
              <div class="protocol-round-sub">raw request -> tool call -> tool response -> continuation request -> final response</div>
            </div>
            <div class="protocol-round-meta">
              ${summaryBits.map((item) => `<span class="round-summary-pill summary-request">${escapeHtml(item)}</span>`).join('')}
            </div>
          </summary>
          <div class="protocol-round-content">
            <div class="protocol-chain">${steps.join('') || '<div class="empty-hint">当前 round 没有可展示的协议步骤。</div>'}</div>
          </div>
        </details>
      `;
    })
    .join('');
}

function createLeafNode(key, value) {
  const leaf = document.createElement('div');
  leaf.className = 'json-leaf';

  const head = document.createElement('div');
  head.className = 'json-leaf-head';

  if (key != null && key !== '') {
    const keyEl = document.createElement('span');
    keyEl.className = 'json-key';
    keyEl.textContent = String(key);
    head.appendChild(keyEl);
  }

  const kind = document.createElement('span');
  kind.className = 'json-kind';
  kind.textContent = primitiveClass(value);
  head.appendChild(kind);

  const body = document.createElement('div');
  body.className = `json-value ${primitiveClass(value)}`;
  body.textContent = primitiveText(value);

  leaf.appendChild(head);
  leaf.appendChild(body);
  return leaf;
}

function createStructuredNode(key, value, depth = 0, options = {}) {
  if (!isStructuredValue(value)) {
    return createLeafNode(key, value);
  }

  const details = document.createElement('details');
  details.className = 'json-node';
  details.open = depth < (options.openDepth ?? 1);

  const summary = document.createElement('summary');
  summary.className = 'json-summary';

  if (key != null && key !== '') {
    const keyEl = document.createElement('span');
    keyEl.className = 'json-key';
    keyEl.textContent = String(key);
    summary.appendChild(keyEl);
  }

  const kind = document.createElement('span');
  kind.className = 'json-kind';
  kind.textContent = describeStructuredValue(value);
  summary.appendChild(kind);
  details.appendChild(summary);

  const children = document.createElement('div');
  children.className = 'json-children';

  if (Array.isArray(value)) {
    if (value.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'json-empty';
      empty.textContent = '[]';
      children.appendChild(empty);
    } else {
      value.forEach((entry, index) => {
        children.appendChild(createStructuredNode(index, entry, depth + 1, options));
      });
    }
  } else {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'json-empty';
      empty.textContent = '{}';
      children.appendChild(empty);
    } else {
      entries.forEach(([childKey, childValue]) => {
        children.appendChild(createStructuredNode(childKey, childValue, depth + 1, options));
      });
    }
  }

  details.appendChild(children);
  return details;
}

function renderStructuredValue(container, value, { emptyText = 'No data.', rootLabel = 'root', openDepth = 1 } = {}) {
  container.innerHTML = '';

  if (value == null || (typeof value === 'string' && !value.trim())) {
    const empty = document.createElement('div');
    empty.className = 'empty-hint';
    empty.textContent = emptyText;
    container.appendChild(empty);
    return;
  }

  let normalized = value;
  if (typeof normalized === 'string') {
    const parsed = maybeParseJsonText(normalized);
    if (parsed != null) {
      normalized = parsed;
    }
  }

  if (isStructuredValue(normalized)) {
    container.appendChild(createStructuredNode(rootLabel, normalized, 0, { openDepth }));
    return;
  }

  const plain = document.createElement('pre');
  plain.className = 'json-plain';
  plain.textContent = String(normalized);
  container.appendChild(plain);
}

function normalizeJsonDisplayValue(value) {
  let normalized = value;
  if (typeof normalized === 'string') {
    const parsed = maybeParseJsonText(normalized);
    if (parsed != null) {
      normalized = parsed;
    }
  }
  return normalized;
}

function primitiveJsonLiteral(value) {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  const text = safeJsonString(value, '');
  return text || String(value ?? '');
}

function describeJsonCollection(value) {
  if (Array.isArray(value)) {
    return `${value.length} item${value.length === 1 ? '' : 's'}`;
  }
  const size = Object.keys(value || {}).length;
  return `${size} key${size === 1 ? '' : 's'}`;
}

function jsonInlinePreview(value, depth = 0) {
  if (!isStructuredValue(value) || depth > 1) {
    return primitiveJsonLiteral(typeof value === 'string' ? truncateText(value, 36) : value);
  }

  if (Array.isArray(value)) {
    if (!value.length) {
      return '[]';
    }
    const items = value
      .slice(0, 2)
      .map((entry) => jsonInlinePreview(entry, depth + 1))
      .filter(Boolean);
    return `[${items.join(', ')}${value.length > 2 ? ', ...' : ''}]`;
  }

  const entries = Object.entries(value);
  if (!entries.length) {
    return '{}';
  }
  const parts = entries
    .slice(0, 2)
    .map(([key, childValue]) => `${JSON.stringify(String(key))}: ${jsonInlinePreview(childValue, depth + 1)}`);
  return `{ ${parts.join(', ')}${entries.length > 2 ? ', ...' : ''} }`;
}

function appendJsonCodeKey(line, key) {
  if (key == null || key === '') {
    return;
  }
  const keyEl = document.createElement('span');
  keyEl.className = 'json-code-key';
  keyEl.textContent = JSON.stringify(String(key));
  line.appendChild(keyEl);

  const colon = document.createElement('span');
  colon.className = 'json-code-punctuation';
  colon.textContent = ': ';
  line.appendChild(colon);
}

function appendJsonCodeComma(line) {
  const comma = document.createElement('span');
  comma.className = 'json-code-punctuation';
  comma.textContent = ',';
  line.appendChild(comma);
}

function createJsonCodeLeafNode(key, value, { isLast = true } = {}) {
  const line = document.createElement('div');
  line.className = 'json-code-line json-code-leaf-line';
  appendJsonCodeKey(line, key);

  const valueEl = document.createElement('span');
  valueEl.className = `json-code-value ${primitiveClass(value)}`;
  valueEl.textContent = primitiveJsonLiteral(value);
  line.appendChild(valueEl);

  if (!isLast) {
    appendJsonCodeComma(line);
  }
  return line;
}

function createJsonCodeStructuredNode(key, value, depth = 0, options = {}) {
  if (!isStructuredValue(value)) {
    return createJsonCodeLeafNode(key, value, options);
  }

  const isArray = Array.isArray(value);
  const openToken = isArray ? '[' : '{';
  const closeToken = isArray ? ']' : '}';
  const details = document.createElement('details');
  details.className = 'json-code-node';
  details.open = depth < (options.openDepth ?? 1);

  const summary = document.createElement('summary');
  summary.className = 'json-code-summary';

  const line = document.createElement('div');
  line.className = 'json-code-line json-code-opening-line';
  appendJsonCodeKey(line, key);

  const openView = document.createElement('span');
  openView.className = 'json-code-open-view';
  const openBrace = document.createElement('span');
  openBrace.className = 'json-code-punctuation';
  openBrace.textContent = openToken;
  openView.appendChild(openBrace);
  line.appendChild(openView);

  const closedView = document.createElement('span');
  closedView.className = 'json-code-closed-view';
  const collapsedInline = document.createElement('span');
  collapsedInline.className = 'json-code-collapsed-inline';
  collapsedInline.textContent = jsonInlinePreview(value);
  closedView.appendChild(collapsedInline);
  if (!options.isLast) {
    const closedComma = document.createElement('span');
    closedComma.className = 'json-code-punctuation';
    closedComma.textContent = ',';
    closedView.appendChild(closedComma);
  }
  line.appendChild(closedView);

  const meta = document.createElement('span');
  meta.className = 'json-code-meta';
  meta.textContent = describeJsonCollection(value);
  line.appendChild(meta);

  summary.appendChild(line);
  details.appendChild(summary);

  const children = document.createElement('div');
  children.className = 'json-code-children';

  const entries = isArray ? value.map((entry, index) => [index, entry]) : Object.entries(value);
  entries.forEach(([childKey, childValue], index) => {
    children.appendChild(
      createJsonCodeStructuredNode(childKey, childValue, depth + 1, {
        ...options,
        isLast: index === entries.length - 1
      })
    );
  });

  const closing = document.createElement('div');
  closing.className = 'json-code-line json-code-closing-line';
  const closingToken = document.createElement('span');
  closingToken.className = 'json-code-punctuation';
  closingToken.textContent = closeToken;
  closing.appendChild(closingToken);
  if (!options.isLast) {
    appendJsonCodeComma(closing);
  }
  children.appendChild(closing);

  details.appendChild(children);
  return details;
}

function formatJsonSource(value) {
  const normalized = normalizeJsonDisplayValue(value);

  const text = safeJsonString(normalized, '');
  if (text) {
    return text;
  }
  return typeof normalized === 'string' ? normalized : String(normalized ?? '');
}

function renderJsonSourceValue(container, value, { emptyText = 'No data.', openDepth = 1 } = {}) {
  container.innerHTML = '';

  if (value == null || (typeof value === 'string' && !value.trim())) {
    const empty = document.createElement('div');
    empty.className = 'empty-hint';
    empty.textContent = emptyText;
    container.appendChild(empty);
    return;
  }

  const normalized = normalizeJsonDisplayValue(value);
  if (isStructuredValue(normalized)) {
    const root = createJsonCodeStructuredNode('', normalized, 0, { openDepth, isLast: true });
    root.classList.add('json-code-root');
    container.appendChild(root);
    return;
  }

  const plain = document.createElement('pre');
  plain.className = 'json-source';
  plain.textContent = formatJsonSource(normalized);
  container.appendChild(plain);
}

function updateJsonModalScrollState() {
  const scrollBox = els.jsonModalScroll;
  if (!scrollBox) {
    return;
  }

  const scrollTop = Math.max(0, Math.round(scrollBox.scrollTop || 0));
  const clientHeight = Math.max(0, Math.round(scrollBox.clientHeight || 0));
  const scrollHeight = Math.max(0, Math.round(scrollBox.scrollHeight || 0));
  const maxScrollable = Math.max(0, scrollHeight - clientHeight);
  const percent = maxScrollable > 0 ? Math.round((scrollTop / maxScrollable) * 100) : 0;

  els.jsonModalScrollTopValue.textContent = `scrollTop: ${scrollTop}`;
  els.jsonModalClientHeightValue.textContent = `clientHeight: ${clientHeight}`;
  els.jsonModalScrollHeightValue.textContent = `scrollHeight: ${scrollHeight}`;
  els.jsonModalScrollPercentValue.textContent = `progress: ${percent}%`;
}

function scrollJsonModalTo(position = 'top') {
  const scrollBox = els.jsonModalScroll;
  if (!scrollBox) {
    return;
  }

  if (position === 'bottom') {
    scrollBox.scrollTo({
      top: scrollBox.scrollHeight,
      left: 0,
      behavior: 'auto'
    });
  } else {
    scrollBox.scrollTo({
      top: 0,
      left: 0,
      behavior: 'auto'
    });
  }
  updateJsonModalScrollState();
}

function syncJsonModalActionState() {
  const normalized = normalizeJsonDisplayValue(state.modal?.value);
  const structured = isStructuredValue(normalized);
  const sourceMode = state.modal?.mode === 'source';
  if (els.jsonModalViewJson) {
    els.jsonModalViewJson.textContent = sourceMode ? 'view tree' : 'view json';
  }
  if (els.jsonModalCopyJson) {
    els.jsonModalCopyJson.disabled = !state.modal;
  }
  if (els.jsonModalDownloadJson) {
    els.jsonModalDownloadJson.disabled = !state.modal;
  }
  if (els.jsonModalCollapse) {
    els.jsonModalCollapse.disabled = !structured;
  }
  if (els.jsonModalExpand) {
    els.jsonModalExpand.disabled = !structured;
  }
}

function jsonModalFileName() {
  const base = String(state.modal?.title || 'codex-viewer-json')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `${base || 'codex-viewer-json'}.json`;
}

async function copyJsonModalSource() {
  if (!state.modal) {
    return;
  }

  const text = formatJsonSource(state.modal.value);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', 'true');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setNote(`Copied JSON source: ${jsonModalFileName()}`);
  } catch (error) {
    setNote(`Failed to copy JSON source: ${String(error?.message || error)}`, true);
  }
}

function downloadJsonModalSource() {
  if (!state.modal) {
    return;
  }

  const blob = new Blob([formatJsonSource(state.modal.value)], {
    type: 'application/json;charset=utf-8'
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = jsonModalFileName();
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setNote(`Downloaded JSON source: ${anchor.download}`);
}

function renderJsonModalContent({ openDepth = 3 } = {}) {
  if (!state.modal) {
    return;
  }

  const metaBase = String(state.modal.baseMeta || state.modal.meta || 'structured tree view');
  const sourceMode = state.modal.mode === 'source';
  els.jsonModalMeta.textContent = sourceMode ? `${metaBase} · formatted json view` : metaBase;

  if (sourceMode) {
    renderJsonSourceValue(els.jsonModalBody, state.modal.value, {
      emptyText: 'No data.',
      openDepth
    });
  } else {
    renderStructuredValue(els.jsonModalBody, state.modal.value, {
      emptyText: 'No data.',
      rootLabel: state.modal.rootLabel || 'root',
      openDepth
    });
  }
  syncJsonModalActionState();
}

function openJsonModal({ title = 'json viewer', meta = 'structured tree view', value = null, rootLabel = 'root' } = {}) {
  state.modal = { title, meta, baseMeta: meta, value, rootLabel, mode: 'tree' };
  els.jsonModalTitle.textContent = title;
  renderJsonModalContent({ openDepth: 3 });
  els.jsonModalScroll.scrollTop = 0;
  els.jsonModalScroll.scrollLeft = 0;
  updateJsonModalScrollState();
  els.jsonModal.hidden = false;
  document.body.classList.add('modal-open');
  requestAnimationFrame(() => {
    updateJsonModalScrollState();
    els.jsonModalScroll.focus({ preventScroll: true });
  });
}

function closeJsonModal() {
  state.modal = null;
  els.jsonModal.hidden = true;
  document.body.classList.remove('modal-open');
  els.jsonModalBody.innerHTML = '';
  syncJsonModalActionState();
  els.jsonModalScroll.scrollTop = 0;
  els.jsonModalScroll.scrollLeft = 0;
  updateJsonModalScrollState();
}

function rerenderJsonModal(openDepth) {
  if (!state.modal) {
    return;
  }
  if (state.modal.mode === 'source') {
    renderJsonModalContent({ openDepth });
  } else {
    renderStructuredValue(els.jsonModalBody, state.modal.value, {
      emptyText: 'No data.',
      rootLabel: state.modal.rootLabel || 'root',
      openDepth
    });
    syncJsonModalActionState();
  }
  requestAnimationFrame(() => {
    updateJsonModalScrollState();
  });
}

function renderJsonPreviewCard(
  container,
  value,
  { emptyText = 'No data.', title = 'json', rootLabel = 'root', buttonLabel = 'open full' } = {}
) {
  container.innerHTML = '';

  if (value == null || (typeof value === 'string' && !value.trim())) {
    const empty = document.createElement('div');
    empty.className = 'empty-hint';
    empty.textContent = emptyText;
    container.appendChild(empty);
    return;
  }

  let normalized = value;
  if (typeof normalized === 'string') {
    const parsed = maybeParseJsonText(normalized);
    if (parsed != null) {
      normalized = parsed;
    }
  }

  const card = document.createElement('article');
  card.className = 'json-preview-card';

  const top = document.createElement('div');
  top.className = 'json-preview-top';

  const kind = document.createElement('span');
  kind.className = 'json-kind';
  kind.textContent = isStructuredValue(normalized) ? describeStructuredValue(normalized) : typeof normalized;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghost mini';
  button.textContent = buttonLabel;
  button.addEventListener('click', () => {
    openJsonModal({
      title,
      meta: `${title} · ${kind.textContent}`,
      value: normalized,
      rootLabel
    });
  });

  top.appendChild(kind);
  top.appendChild(button);

  const body = document.createElement('div');
  body.className = 'json-preview-text';
  body.textContent = summarizePreview(normalized);

  card.appendChild(top);
  card.appendChild(body);
  container.appendChild(card);
}

function selectPayloadPreview(event) {
  if (event?.type === 'model.request') {
    return {
      raw_request_body: event?.payload?.request_body || null,
      normalized_request: event?.payload?.normalized_request || null,
      normalized_messages: event?.payload?.normalized_messages || [],
      message_body: event?.message_body || null
    };
  }

  if (event?.body_json) {
    return event.body_json;
  }

  if (event?.payload?.request_body) {
    return event.payload.request_body;
  }

  if (event?.payload?.response) {
    return event.payload.response;
  }

  if (event?.payload?.message) {
    return event.payload.message;
  }

  if (event?.message_body) {
    return event.message_body;
  }

  if (typeof event?.body_preview === 'string' && event.body_preview.trim()) {
    return event.body_preview;
  }

  if (typeof event?.body_text === 'string' && event.body_text.trim()) {
    return event.body_text;
  }

  if (event?.item) {
    return safeJsonString(event.item, 'Unable to serialize item');
  }

  if (event?.payload) {
    return safeJsonString(event.payload, 'Unable to serialize payload');
  }

  return 'No payload preview.';
}

function renderEventDetail() {
  let picked = state.events.find((event) => event.id === state.selectedEventId) || null;
  if (!picked && state.events.length > 0) {
    picked = preferredInspectorFallbackEvent(state.events);
    if (picked?.id) {
      state.selectedEventId = picked.id;
    }
  }

  if (!picked) {
    els.eventHero.textContent = '选择左侧事件查看结构化信息。';
    renderInspectorHighlights([]);
    els.eventFacts.innerHTML = '<div class="fact-empty">请选择左侧事件。</div>';
    state.flowDetailLookup = new Map();
    els.requestOverview.innerHTML = '<div class="empty-hint">请选择左侧事件。</div>';
    els.responseFlow.innerHTML = '<div class="empty-hint">当前还没有可展示的 response flow。</div>';
    els.protocolFlow.innerHTML = '<div class="empty-hint">当前还没有可展示的 protocol chain。</div>';
    els.eventMessages.innerHTML = '<div class="empty-hint">当前事件没有结构化 message body。</div>';
    renderJsonPreviewCard(els.eventHeaders, null, { emptyText: 'No headers captured.' });
    renderJsonPreviewCard(els.eventPayload, null, { emptyText: 'No payload preview.' });
    renderJsonPreviewCard(els.eventDetail, null, { emptyText: '选择左侧事件查看结构化 JSON。' });
    return;
  }

  const view = describeEventView(picked);
  const facts = buildInspectorFacts(picked);
  const highlights = buildInspectorHighlights(picked, view);
  const messages = buildInspectorMessages(picked);
  const detailLookup = new Map();

  els.eventHero.innerHTML = `
    <div class="hero-kicker">${escapeHtml(view.badge || 'system')} · ${escapeHtml(view.kicker || 'event')}</div>
    <div class="hero-title">${escapeHtml(view.title)}</div>
    <div class="hero-sub">${escapeHtml(view.path ? `${view.path}\n${view.summary}` : view.summary)}</div>
  `;
  renderInspectorHighlights(highlights);
  renderInspectorFacts(facts);
  renderRequestOverview(picked, detailLookup);
  renderResponseFlow(picked, detailLookup);
  renderProtocolFlow(picked);
  state.flowDetailLookup = detailLookup;
  renderInspectorMessages(messages);
  renderJsonPreviewCard(els.eventHeaders, picked?.headers, {
    emptyText: 'No headers captured.',
    title: 'headers',
    rootLabel: 'headers',
    buttonLabel: 'open headers'
  });
  renderJsonPreviewCard(els.eventPayload, selectPayloadPreview(picked), {
    emptyText: 'No payload preview.',
    title: 'payload preview',
    rootLabel: 'payload',
    buttonLabel: 'open payload'
  });
  renderJsonPreviewCard(els.eventDetail, picked, {
    emptyText: '选择左侧事件查看结构化 JSON。',
    title: 'raw event json',
    rootLabel: 'event',
    buttonLabel: 'open raw'
  });
}

function setEvents(events) {
  state.events = Array.isArray(events) ? events.slice() : [];
  state.timelineGroupsOpen = {};
  let selected = null;
  if (!state.selectedEventId && state.events.length > 0) {
    selected = latestSurfacedEvent(state.events) || null;
    state.selectedEventId = selected?.id || null;
  } else if (state.selectedEventId) {
    selected = state.events.find((event) => event.id === state.selectedEventId) || null;
    if (!selected || !shouldSurfaceEvent(selected)) {
      selected = latestSurfacedEvent(state.events) || null;
      state.selectedEventId = selected?.id || null;
    }
  }
  if (selected) {
    setDetailTab(preferredDetailTabForEvent(selected));
  }
  renderEventList();
  renderEventDetail();
}

function appendEvent(event) {
  if (!event || typeof event !== 'object') {
    return;
  }

  state.events.push(event);
  if (state.events.length > 3000) {
    state.events.splice(0, state.events.length - 3000);
  }

  const nearBottom = els.eventList.scrollTop + els.eventList.clientHeight >= els.eventList.scrollHeight - 60;
  let selected = null;
  if (!state.selectedEventId || nearBottom) {
    selected = shouldSurfaceEvent(event)
      ? event
      : latestSurfacedEvent(state.events) || null;
    state.selectedEventId = selected
      ? selected.id
      : state.selectedEventId;
  }
  if (selected) {
    setDetailTab(preferredDetailTabForEvent(selected));
  }

  renderEventList();
  renderEventDetail();
  if (nearBottom) {
    els.eventList.scrollTop = els.eventList.scrollHeight;
  }
}

function send(payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  state.ws.send(JSON.stringify(payload));
  return true;
}

function fitAndResize() {
  if (!state.fitAddon || !state.terminal) {
    return;
  }
  state.fitAddon.fit();
  send({ type: 'resize', cols: state.terminal.cols, rows: state.terminal.rows });
}

function handleMessage(raw) {
  let message = null;
  try {
    message = JSON.parse(String(raw.data || '{}'));
  } catch {
    return;
  }

  if (message.type === 'snapshot') {
    state.activeRunId = Number(message.runId || 0) || state.activeRunId;
    renderStatus(message.status || {});
    renderStats(message.stats || {});
    renderProxy(message.proxy || {});
    renderSystemDefaults(message.defaults || null);
    setEvents(message.events || []);
    if (message.status?.state !== 'running') {
      finalizePendingConversationTurn(message.status || {});
    }
    fitAndResize();
    return;
  }

  if (message.type === 'started') {
    state.activeRunId = Number(message.runId || 0) || state.activeRunId;
    renderStatus(message.status || {});
    renderStats(message.stats || {});
    renderProxy(message.proxy || {});
    renderSystemDefaults(message.defaults || null);
    setEvents(message.events || []);
    if (state.conversation.pendingTurn && !state.conversation.pendingTurn.run_id) {
      state.conversation.pendingTurn.run_id = state.activeRunId;
      renderConversationStatus();
    }
    if (message.status?.state === 'running') {
      setNote(`Run #${message.runId} started`);
    } else if (message.status?.error) {
      setNote(String(message.status.error), true);
    } else {
      setNote(`Run #${message.runId} failed to start`, true);
    }
    return;
  }

  if (message.type === 'status') {
    renderStatus(message.status || {});
    if (message.status?.state !== 'running') {
      finalizePendingConversationTurn(message.status || {});
    }
    return;
  }

  if (message.type === 'proxy.status') {
    renderProxy(message.proxy || {});
    return;
  }

  if (message.type === 'pong') {
    if (state.wsPongTimer) {
      clearTimeout(state.wsPongTimer);
      state.wsPongTimer = null;
    }
    return;
  }

  if (message.type === 'codex.event') {
    const event = message.event || null;
    appendEvent(event);
    renderStats(message.stats || {});
    if (state.conversation.pendingTurn && !state.conversation.pendingTurn.run_id) {
      const eventRunId = Number(event?.runId || event?.run_id || 0);
      if (eventRunId > 0) {
        state.conversation.pendingTurn.run_id = eventRunId;
        renderConversationStatus();
      }
    }
    const eventType = String(event?.type || '').trim().toLowerCase();
    if (eventType === 'model.response.completed' || eventType === 'response.completed') {
      finalizePendingConversationTurn({ state: 'completed' });
    }
    return;
  }

  if (message.type === 'output') {
    const text = message.output?.data;
    if (typeof text === 'string' && text.length > 0) {
      state.terminal.write(text);
    }
    return;
  }

  if (message.type === 'error') {
    const info = String(message.message || 'unknown error');
    if (state.conversation.pendingTurn && !state.conversation.pendingTurn.run_id) {
      state.conversation.pendingTurn = null;
      renderConversationStatus();
    }
    setNote(info, true);
    state.terminal.write(`\r\n[codex-viewer] ${info}\r\n`);
    return;
  }

  if (message.type === 'stopped') {
    renderStatus(message.status || {});
    renderStats(message.stats || {});
    finalizePendingConversationTurn(message.status || {}, { force: true });
    setNote(message.stopped ? 'Session stopped' : 'No running session');
  }
}

function connectSocket() {
  if (state.ws) {
    const readyState = state.ws.readyState;
    if (readyState === WebSocket.OPEN || readyState === WebSocket.CONNECTING || readyState === WebSocket.CLOSING) {
      return;
    }
    state.ws = null;
  }
  clearWsHeartbeat();

  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${protocol}://${window.location.host}/ws/terminal`);
  state.ws = ws;
  const seq = state.wsSeq + 1;
  state.wsSeq = seq;

  ws.addEventListener('open', () => {
    if (seq !== state.wsSeq || ws !== state.ws) {
      return;
    }
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    setSocketState(true);
    setNote('WebSocket connected');
    startWsHeartbeat();
  });
  ws.addEventListener('message', handleMessage);
  ws.addEventListener('close', async (event) => {
    if (seq !== state.wsSeq || ws !== state.ws) {
      return;
    }
    state.ws = null;
    clearWsHeartbeat();
    setSocketState(false);
    if (state.manualClose) {
      return;
    }
    const detail = await describeSocketClose();
    const suffix = event?.code ? ` [code ${event.code}]` : '';
    setNote(`${detail}${suffix}`, true);
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
    }
    state.reconnectTimer = setTimeout(connectSocket, 1200);
  });
  ws.addEventListener('error', () => {
    if (seq !== state.wsSeq || ws !== state.ws) {
      return;
    }
    setSocketState(false);
  });
}

function startCommand() {
  switchConversationWorkspace({ cwd: currentWorkdir(), force: false });
  const command = String(els.command.value || '').trim();
  if (!command) {
    setNote('Command 不能为空', true);
    return;
  }

  if (state.uploadPending) {
    setNote('附件仍在上传中，请稍候再发送。', true);
    return;
  }

  if (looksLikePromptInput(command)) {
    const model = String(els.model.value || '').trim() || undefined;
    const attachments = attachmentPayload();
    const payload = {
      type: 'start',
      task: command,
      model,
      cwd: String(els.workdir.value || '').trim() || undefined,
      attachments,
      conversation: buildConversationPayload()
    };
    if (!send(payload)) {
      setNote('WebSocket not connected', true);
      return;
    }
    state.conversation.pendingTurn = {
      run_id: null,
      user: command,
      model: model || String(state.systemDefaults?.model || ''),
      attachments,
      started_at: new Date().toISOString()
    };
    renderConversationStatus();
    setNote(
      attachments.length
        ? `Detected natural-language input in command box, running as codex exec --json with ${attachments.length} attachment(s)`
        : 'Detected natural-language input in command box, running as codex exec --json'
    );
    return;
  }

  const payload = {
    type: 'start',
    command: command || undefined,
    cwd: String(els.workdir.value || '').trim() || undefined
  };
  if (!send(payload)) {
    setNote('WebSocket not connected', true);
  }
}

function runTask() {
  switchConversationWorkspace({ cwd: currentWorkdir(), force: false });
  const task = String(els.task.value || '').trim();
  if (!task) {
    setNote('Task 不能为空', true);
    return;
  }

  if (handleComposerSlashCommand(task)) {
    return;
  }

  if (state.uploadPending) {
    setNote('附件仍在上传中，请稍候再发送。', true);
    return;
  }

  const model = String(els.model.value || '').trim() || undefined;
  const attachments = attachmentPayload();
  const payload = {
    type: 'start',
    task,
    model,
    cwd: String(els.workdir.value || '').trim() || undefined,
    attachments,
    conversation: buildConversationPayload()
  };

  if (!send(payload)) {
    setNote('WebSocket not connected', true);
    return;
  }

  els.task.value = '';
  renderSlashHints();

  state.conversation.pendingTurn = {
    run_id: null,
    user: task,
    model: model || String(state.systemDefaults?.model || ''),
    attachments,
    started_at: new Date().toISOString()
  };
  renderConversationStatus();
  const attachmentCount = attachments.length || 0;
  setNote(
    attachmentCount > 0
      ? `Task submitted with ${attachmentCount} attachment(s): codex exec --json`
      : 'Task submitted: codex exec --json'
  );
}

function setupTerminal() {
  const terminal = new Terminal({
    cursorBlink: true,
    scrollback: 15000,
    fontFamily: '"JetBrains Mono", "IBM Plex Mono", Menlo, monospace',
    fontSize: 13,
    lineHeight: 1.18,
    theme: {
      background: '#090b0d',
      foreground: '#d6dde7',
      cursor: '#67d981',
      cursorAccent: '#090b0d',
      selectionBackground: '#264332'
    }
  });

  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  terminal.open(els.terminal);
  state.terminal = terminal;
  state.fitAddon = fitAddon;

  terminal.onData((data) => send({ type: 'input', data }));
  terminal.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));

  window.addEventListener('resize', fitAndResize);
  fitAndResize();
  terminal.focus();
  terminal.write('[codex-viewer] terminal ready (proxy mode)\r\n');
}

function bindFilters() {
  const buttons = Array.from(document.querySelectorAll('.filter'));
  for (const button of buttons) {
    button.addEventListener('click', () => {
      state.filter = button.dataset.filter || 'all';
      for (const b of buttons) {
        b.classList.toggle('active', b === button);
      }
      renderEventList();
    });
  }
}

function clearEvents() {
  state.events = [];
  state.selectedEventId = null;
  state.flowDetailLookup = new Map();
  state.timelineGroupsOpen = {};
  renderEventList();
  renderEventDetail();
  renderStats({ ...ZERO_STATS });
}

function bindComposer() {
  const modifierLabel = navigator.platform.toLowerCase().includes('mac') ? 'Cmd' : 'Ctrl';
  els.composerHint.textContent = `${modifierLabel} + Enter to send`;
  setInputTheme(readInputTheme());
  setThreadsCollapsed(readThreadsCollapsed());
  setModelPickerOpen(false);

  els.inputThemeToggle?.addEventListener('click', () => {
    setInputTheme(state.inputTheme === 'light' ? 'dark' : 'light');
  });

  els.pickAttachments.addEventListener('click', () => els.attachmentInput.click());
  els.pickImages.addEventListener('click', () => els.imageInput.click());
  els.pickFiles.addEventListener('click', () => els.fileInput.click());

  const handleSelection = (event) => {
    uploadAttachmentFiles(event.target.files).catch((error) => {
      setNote(String(error.message || error), true);
    });
  };

  els.attachmentInput.addEventListener('change', handleSelection);
  els.imageInput.addEventListener('change', handleSelection);
  els.fileInput.addEventListener('change', handleSelection);

  els.task.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      runTask();
    }
  });
  els.task.addEventListener('input', () => {
    renderSlashHints();
  });
  els.slashHints?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-slash-command]');
    if (!button) {
      return;
    }
    els.task.value = button.dataset.slashCommand || '';
    renderSlashHints(true);
    els.task.focus();
  });

  els.command.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      startCommand();
    }
  });

  els.modelPickerTrigger?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    setModelPickerOpen(!state.modelPickerOpen);
  });

  els.modelPickerMenu?.addEventListener('click', (event) => {
    const option = event.target.closest('[data-model-option]');
    if (!option) {
      return;
    }
    const value = String(option.dataset.modelOption || '').trim();
    if (!value) {
      return;
    }
    applyModelSelection(value);
    setModelPickerOpen(false);
  });

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!state.modelPickerOpen) {
        return;
      }
      const target = event.target;
      if (target?.closest?.('#modelPickerTrigger') || target?.closest?.('#modelPickerMenu')) {
        return;
      }
      setModelPickerOpen(false);
    },
    true
  );

  document.addEventListener('focusin', (event) => {
    if (!state.modelPickerOpen) {
      return;
    }
    const target = event.target;
    if (target?.closest?.('.model-field')) {
      return;
    }
    setModelPickerOpen(false);
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.modelPickerOpen) {
      setModelPickerOpen(false);
    }
  });

  els.model.addEventListener('input', () => {
    state.modelTouched = els.model.value.trim().length > 0;
    renderModelPickerState();
  });

  els.threadsToggle?.addEventListener('click', () => {
    setThreadsCollapsed(!state.threadsCollapsed);
  });

  renderAttachments();
  renderConversationStatus();
  renderSlashHints();
  renderModelPickerState();
}

function bindResponseFlow() {
  const openDetail = (event) => {
    const button = event.target.closest('[data-detail-key]');
    if (!button) {
      return;
    }

    const key = String(button.dataset.detailKey || '');
    const entry = state.flowDetailLookup.get(key);
    if (!entry) {
      return;
    }

    openJsonModal({
      title: entry.title || 'detail',
      meta: entry.meta || 'structured detail',
      value: entry.value,
      rootLabel: entry.rootLabel || 'detail'
    });
  };

  els.responseFlow.addEventListener('click', openDetail);
  els.requestOverview.addEventListener('click', openDetail);
  els.protocolFlow.addEventListener('click', openDetail);
}

function bindDetailTabs() {
  for (const button of els.detailTabs || []) {
    button.addEventListener('click', () => {
      setDetailTab(button.dataset.detailTab || 'overview');
    });
  }
  renderDetailTabState();
}

function bindAppTabs() {
  for (const button of els.appTabs || []) {
    button.addEventListener('click', () => {
      setAppTab(button.dataset.appTab || 'input');
    });
  }

  for (const button of els.viewerTabs || []) {
    button.addEventListener('click', () => {
      setAppTab('visualization');
      setViewerTab(button.dataset.viewTab || 'request');
    });
  }

  renderAppTabState();
  renderViewerTabState();
}

function bindJsonModal() {
  const forceScrollModalBody = (deltaY = 0, deltaX = 0) => {
    if (!state.modal) {
      return false;
    }

    const scrollBox = els.jsonModalScroll;
    if (!scrollBox) {
      return false;
    }

    const maxTop = Math.max(0, scrollBox.scrollHeight - scrollBox.clientHeight);
    const maxLeft = Math.max(0, scrollBox.scrollWidth - scrollBox.clientWidth);
    if (maxTop <= 0 && maxLeft <= 0) {
      return false;
    }

    if (deltaY) {
      scrollBox.scrollTop = Math.min(maxTop, Math.max(0, scrollBox.scrollTop + deltaY));
    }
    if (deltaX) {
      scrollBox.scrollLeft = Math.min(maxLeft, Math.max(0, scrollBox.scrollLeft + deltaX));
    }
    updateJsonModalScrollState();
    return true;
  };

  els.jsonModalClose.addEventListener('click', closeJsonModal);
  els.jsonModalBackdrop.addEventListener('click', closeJsonModal);
  els.jsonModalScrollTop.addEventListener('click', () => scrollJsonModalTo('top'));
  els.jsonModalViewJson.addEventListener('click', () => {
    if (!state.modal) {
      return;
    }
    state.modal.mode = state.modal.mode === 'source' ? 'tree' : 'source';
    renderJsonModalContent({ openDepth: 3 });
    els.jsonModalScroll.scrollTop = 0;
    els.jsonModalScroll.scrollLeft = 0;
    updateJsonModalScrollState();
  });
  els.jsonModalCopyJson.addEventListener('click', () => {
    copyJsonModalSource().catch((error) => {
      setNote(`Failed to copy JSON source: ${String(error?.message || error)}`, true);
    });
  });
  els.jsonModalDownloadJson.addEventListener('click', downloadJsonModalSource);
  els.jsonModalScrollBottom.addEventListener('click', () => scrollJsonModalTo('bottom'));
  els.jsonModalExpand.addEventListener('click', () => rerenderJsonModal(99));
  els.jsonModalCollapse.addEventListener('click', () => rerenderJsonModal(0));
  els.jsonModalScroll.addEventListener('scroll', updateJsonModalScrollState, { passive: true });
  els.jsonModal.addEventListener(
    'wheel',
    (event) => {
      if (!state.modal) {
        return;
      }

      const consumed = forceScrollModalBody(event.deltaY, event.deltaX);
      if (consumed) {
        event.preventDefault();
      }
    },
    { passive: false }
  );
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.modal) {
      closeJsonModal();
      return;
    }

    if (!state.modal) {
      return;
    }

    if (event.key === 'ArrowDown') {
      if (forceScrollModalBody(48, 0)) {
        event.preventDefault();
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      if (forceScrollModalBody(-48, 0)) {
        event.preventDefault();
      }
      return;
    }

    if (event.key === 'PageDown' || event.key === ' ') {
      if (forceScrollModalBody(els.jsonModalScroll.clientHeight * 0.85, 0)) {
        event.preventDefault();
      }
      return;
    }

    if (event.key === 'PageUp') {
      if (forceScrollModalBody(-els.jsonModalScroll.clientHeight * 0.85, 0)) {
        event.preventDefault();
      }
      return;
    }

    if (event.key === 'Home') {
      els.jsonModalScroll.scrollTop = 0;
      updateJsonModalScrollState();
      event.preventDefault();
      return;
    }

    if (event.key === 'End') {
      els.jsonModalScroll.scrollTop = els.jsonModalScroll.scrollHeight;
      updateJsonModalScrollState();
      event.preventDefault();
    }
  });
}

function bootstrap() {
  setupTerminal();
  bindFilters();
  bindComposer();
  bindResponseFlow();
  bindAppTabs();
  bindDetailTabs();
  bindJsonModal();
  connectSocket();

  fetch('/api/status')
    .then((res) => res.json())
    .then((payload) => {
      state.activeRunId = Number(payload.runId || 0) || 0;
      renderStatus(payload.status || {});
      renderStats(payload.stats || {});
      renderProxy(payload.proxy || {});
      renderSystemDefaults(payload.defaults || null);
      return Promise.allSettled([
        refreshWorkspaceCheck({ silent: true, cwd: payload.status?.cwd }),
        refreshWorkspaceTree({ silent: true })
      ]);
    })
    .catch(() => setNote('无法获取初始状态', true));

  els.runTask.addEventListener('click', runTask);
  els.newSession.addEventListener('click', startNewConversationSession);
  els.start.addEventListener('click', startCommand);
  els.stop.addEventListener('click', () => send({ type: 'stop' }));
  els.clearEvents.addEventListener('click', clearEvents);
  els.mirrorWorkspace.addEventListener('click', mirrorCurrentWorkspace);
  els.recheckWorkspace.addEventListener('click', () => refreshWorkspaceCheck({ silent: false }));
  els.workspaceTreeRefresh?.addEventListener('click', () => {
    refreshWorkspaceTree({ silent: false }).catch((error) => {
      setNote(String(error.message || error), true);
    });
  });
  els.workspaceTree?.addEventListener('click', handleWorkspaceTreeClick);
  els.workdir.addEventListener('input', scheduleWorkspaceCheck);
  els.workdir.addEventListener('change', () => {
    switchConversationWorkspace({ cwd: currentWorkdir(), force: false });
    refreshWorkspaceTree({ silent: true }).catch(() => {});
  });
  els.workdir.addEventListener('blur', () => {
    switchConversationWorkspace({ cwd: currentWorkdir(), force: false });
    refreshWorkspaceCheck({ silent: true });
    refreshWorkspaceTree({ silent: true }).catch(() => {});
  });
}

window.addEventListener('beforeunload', () => {
  persistConversationForWorkspace(state.conversationWorkspaceKey || currentWorkspaceStorageKey(), state.conversation);
  state.manualClose = true;
  clearWsHeartbeat();
  for (const attachment of state.attachments) {
    if (attachment?.preview_url) {
      URL.revokeObjectURL(attachment.preview_url);
    }
  }
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.close();
  }
});

bootstrap();
