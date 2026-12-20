import { Terminal } from '/vendor/xterm/lib/xterm.mjs';
import { markdown } from './markdown.js';
import { FitAddon } from '/vendor/xterm-addon-fit/lib/addon-fit.mjs';
import { matchesTrace, buildTraceExport, retainedStats, traceBlob } from './trace-tools.js';
import { inspectRequestContext } from './context-inspector.js';
import { isSetup } from './context-selection.js';
import { renderContextWorkbench, readableContextText } from './context-workbench.js';
import { buildContextExport, buildContextAudit, formatContextJson } from './context-export.js';
import { projectName, renderSessionNavigation, normalizeConversationTitle, conversationTurnTitle } from './session-navigation.js';
import { renderRoleLabel, renderModelLabel } from './conversation-labels.js';
import { runControlState, pendingSnapshot } from './run-controls.js';
import { mountJsonTree } from './json-tree.js';
import { capturedAssistantMessages, capturedAssistantText, cliAnswer } from './conversation-output.js';
import { renderFileTree, fileTreeToggleState, fileTreeIcon } from './file-tree.js';
import { createProjectPicker } from './project-picker.js';
import { nativeThreadId, needsNativeSession, nativeTaskPayload } from './native-session.js';
import { mergeAttachmentBatch, attachmentSubmissionError, attachmentTypeLabel, attachmentDeliveryLabel } from './attachment-state.js';
import { archiveConversation, ARCHIVE_KEY, mountComposerFeedback, persistedAttachments } from './composer-feedback.js';
import { renderToolActivity } from './tool-activity.js';
import { createEvidenceReader, generationForRun, renderRunEvidence } from './run-evidence.js';
import { contextWindowState, mountContextWindow } from './context-window.js';
import { t, refresh as refreshUi } from './i18n.js';
import { newConversationId, upgradeConversationStore, updateWorkspaceConversation, historyRecords, renderConversationHistory } from './conversation-history.js';
import { retainCaptureEvent } from './capture-retention.js';
import {
  conversationTraceEvents, runTraceEvents, requestContextFor, contextSelectionId,
  previousTurnContext, sameRunPreview, missingCaptureReason
} from './conversation-trace.js';
import { compactDiagnostic, createFrameBatch, latestFailure, virtualEvents } from './live-events.js';
import { conversationFailure } from './conversation-outcome.js';

const els = {
  codexIcon: document.querySelector('#codexIcon'),
  appFavicon: document.querySelector('#appFavicon'),
  appTabs: Array.from(document.querySelectorAll('.app-tab')),
  appPanes: Array.from(document.querySelectorAll('.app-pane')),
  viewerTabs: Array.from(document.querySelectorAll('.viewer-tab')),
  viewerPanes: Array.from(document.querySelectorAll('.viewer-pane')),
  inputWorkspace: document.querySelector('#inputWorkspace'),
  inputThemeToggle: document.querySelector('#inputThemeToggle'),
  threadsToggle: document.querySelector('#threadsToggle'),
  projectName: document.querySelector('#projectName'),
  openProjectDirectory: document.querySelector('#openProjectDirectory'),
  copyProjectPath: document.querySelector('#copyProjectPath'),
  projectPathStatus: document.querySelector('#projectPathStatus'),
  projectPicker: document.querySelector('#projectPicker'),
  nativeSessionNotice: document.querySelector('#nativeSessionNotice'),
  proxyConnect: document.querySelector('#proxyConnect'),
  proxyConnectCommand: document.querySelector('#proxyConnectCommand'),
  copyProxyCommand: document.querySelector('#copyProxyCommand'),
  captureNotice: document.querySelector('#captureNotice'),
  sessionTurnCount: document.querySelector('#sessionTurnCount'),
  sessionNavTitle: document.querySelector('#sessionNavTitle'),
  renameSession: document.querySelector('#renameSession'),
  renameDialog: document.querySelector('#renameDialog'),
  renameForm: document.querySelector('#renameForm'),
  renameDialogTitle: document.querySelector('#renameDialogTitle'),
  renameInput: document.querySelector('#renameInput'),
  renameCancel: document.querySelector('#renameCancel'),
  threadList: document.querySelector('#threadList'),
  historyList: document.querySelector('#historyList'),
  historyCount: document.querySelector('#historyCount'),
  workspaceTree: document.querySelector('#workspaceTree'),
  workspaceTreeRefresh: document.querySelector('#workspaceTreeRefresh'),
  workspaceTreeCollapse: document.querySelector('#workspaceTreeCollapse'),
  workspaceTreeCount: document.querySelector('#workspaceTreeCount'),
  workspaceTreeSelection: document.querySelector('#workspaceTreeSelection'),
  workdir: document.querySelector('#workdir'),
  command: document.querySelector('#command'),
  task: document.querySelector('#task'),
  model: document.querySelector('#model'),
  modelField: document.querySelector('.model-field'),
  modelPickerTrigger: document.querySelector('#modelPickerTrigger'),
  modelPickerValue: document.querySelector('#modelPickerValue'),
  modelPickerMenu: document.querySelector('#modelPickerMenu'),
  localModelOptions: document.querySelector('#localModelOptions'),
  modelCatalogStatus: document.querySelector('#modelCatalogStatus'),
  customModelForm: document.querySelector('#customModelForm'),
  customModel: document.querySelector('#customModel'),
  traceSearch: document.querySelector('#traceSearch'),
  runAlert: document.querySelector('#runAlert'),
  runAlertMessage: document.querySelector('#runAlertMessage'),
  runAlertHint: document.querySelector('#runAlertHint'),
  fixRunModel: document.querySelector('#fixRunModel'),
  runTitle: document.querySelector('#runTitle'),
  runSubtitle: document.querySelector('#runSubtitle'),
  followEvents: document.querySelector('#followEvents'),
  contextInspector: document.querySelector('#contextInspector'),
  contextDimensions: document.querySelector('#contextDimensions'),
  traceCount: document.querySelector('#traceCount'),
  clearTraceSearch: document.querySelector('#clearTraceSearch'),
  exportTrace: document.querySelector('#exportTrace'),
  exportFilteredTrace: document.querySelector('#exportFilteredTrace'),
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

const THREAD_STORAGE_KEY = 'codex-viewer:thread-memory:v2';
const LEGACY_THREAD_STORAGE_KEY = 'codex-viewer:thread-memory:v1';
const INPUT_THEME_STORAGE_KEY = 'codex-viewer:input-theme:v2';
const THREAD_PANEL_COLLAPSED_STORAGE_KEY = 'codex-viewer:threads-collapsed:v1';
const DEFAULT_WORKSPACE_STORAGE_KEY = '__default__';
const WORKDIR_STORAGE_KEY = 'codex-viewer:workdir:v1';
let modelOptions = [];
let modelCatalogRequest = null;
let projectPicker = null;

function createEmptyConversationState() {
  return {
    viewer_session_id: newConversationId(),
    native_thread_id: null,
    title: '',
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
  snapshotReady: false,
  terminal: null,
  fitAddon: null,
  reconnectTimer: null,
  manualClose: false,
  events: [],
  selectedEventId: null,
  traceScope: 'conversation',
  traceConversationKey: null,
  filter: 'all',
  search: '',
  contextView: 'all',
  contextScope: 'linked',
  contextNode: 'overview',
  contextQuery: '',
  runnerState: 'idle',
  startPending: false,
  stopPending: false,
  stats: { ...ZERO_STATS },
  capture: { max_events: 3000, dropped_events: 0, truncated_payloads: 0 },
  workspace: null,
  activeRunId: 0,
  workspaceCheckTimer: null,
  workspaceCheckGeneration: 0,
  mirrorPending: false,
  autoMirrorAttemptedCwds: new Set(),
  modal: null,
  renameTarget: null,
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
  selectedConversationTurn: null,
  workspaceTreeRoot: '',
  workspaceTreeEntries: new Map(),
  workspaceTreeLoaded: new Set(),
  workspaceTreeExpanded: new Set(),
  workspaceTreeLoading: new Set(),
  workspaceTreeErrors: new Map(),
  workspaceTreeTruncated: new Set(),
  workspaceTreeGeneration: 0,
  workspaceTreeSelected: null,
  inputTheme: 'dark',
  modelPickerOpen: false,
  appTab: 'input',
  viewerTab: 'request',
  detailTab: 'context'
};

const SLASH_COMMANDS = [
  {
    command: '/compact',
    description: '上下文压缩由 Codex 原生管理。手动 /compact 请在接入代理的 Codex 终端使用。'
  },
  {
    command: '/clear',
    description: '开始新的原生 Codex 会话，不清空已捕获的请求。'
  },
  {
    command: '/reset',
    description: '同 /clear。下一条消息创建新的原生会话。'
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

function renderMarkdownHtml(value) {
  const text = String(value ?? '');
  try {
    return markdown.render(text).trim();
  } catch {
    return '<p>' + escapeHtml(text).replaceAll('\n', '<br>') + '</p>';
  }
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
    return { workspaces: {}, readError: t('history.storageUnavailable') };
  }

  try {
    const current = window.localStorage.getItem(THREAD_STORAGE_KEY);
    const raw = current === null ? window.localStorage.getItem(LEGACY_THREAD_STORAGE_KEY) : current;
    const parsed = raw ? JSON.parse(raw) : {};
    const archives = JSON.parse(window.localStorage.getItem(ARCHIVE_KEY) || '[]');
    return upgradeConversationStore(parsed, archives, normalizeWorkspaceKey);
  } catch {
    return { workspaces: {}, readError: t('history.storageUnreadable') };
  }
}

function writeThreadStore(store) {
  if (!storageAvailable() || store.readError) {
    setNote(store.readError || t('history.storageUnavailable'), true);
    return false;
  }

  try {
    window.localStorage.setItem(THREAD_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    setNote(t('history.storageFull'), true);
    return false;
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
  return ['light', 'dark'].includes(theme) ? theme : 'system';
}

function readInputTheme() {
  if (!storageAvailable()) {
    return 'system';
  }

  try {
    return normalizeInputTheme(window.localStorage.getItem(INPUT_THEME_STORAGE_KEY));
  } catch {
    return 'system';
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
  try {
    return window.localStorage.getItem(THREAD_PANEL_COLLAPSED_STORAGE_KEY) !== '0';
  } catch { return true; }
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
    els.threadsToggle.textContent = state.threadsCollapsed ? `显示全部 ${state.conversation.turns.length} 轮` : '仅显示最近 3 轮';
    els.threadsToggle.hidden = state.conversation.turns.length <= 3;
    els.threadsToggle.setAttribute('aria-expanded', String(!state.threadsCollapsed));
  }
  if (els.threadList) {
    els.threadList.dataset.collapsed = state.threadsCollapsed ? '1' : '0';
  }
  writeThreadsCollapsed(state.threadsCollapsed);
}

function setInputTheme(theme) {
  state.themePreference = normalizeInputTheme(theme);
  state.inputTheme = state.themePreference === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : state.themePreference;
  document.body.dataset.inputTheme = state.inputTheme;
  const iconPath = `/assets/codex-${state.inputTheme}.png`;
  els.codexIcon.src = iconPath;
  els.appFavicon.href = iconPath;
  if (els.inputWorkspace) {
    els.inputWorkspace.dataset.inputTheme = state.inputTheme;
  }
  if (els.inputThemeToggle) {
    els.inputThemeToggle.dataset.mode = state.themePreference;
    els.inputThemeToggle.setAttribute('data-i18n-title', 'theme.' + state.themePreference);
    els.inputThemeToggle.textContent = `主题：${{system: '跟随系统', light: '浅色', dark: '深色'}[state.themePreference]}`;
  }
  writeInputTheme(state.themePreference);
}

function workspaceShortLabel(cwd = currentWorkdir()) {
  return projectName(cwd);
}

function normalizeModelKey(value) {
  return String(value || '').trim().toLowerCase();
}

function modelDisplayName(value) {
  const normalized = normalizeModelKey(value);
  if (!normalized) {
    return 'System Default';
  }
  const matched = modelOptions.find((entry) => normalizeModelKey(entry.value) === normalized);
  if (matched) {
    return matched.label;
  }
  return String(value || '').trim();
}

function renderModelPickerState() {
  const current = String(els.model.value || '').trim();
  const open = Boolean(state.modelPickerOpen);
  if (els.modelPickerValue) {
    els.modelPickerValue.innerHTML = renderModelLabel(current ? modelDisplayName(current) : t('model.default', { model: state.systemDefaults?.model || 'default' }));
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
  for (const button of els.modelPickerMenu.querySelectorAll('[data-model-option]')) {
    const value = normalizeModelKey(button?.dataset?.modelOption || '');
    const selected = value === selectedKey;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
}

function setModelPickerOpen(open) {
  state.modelPickerOpen = Boolean(open);
  renderModelPickerState();
  if (open) {
    fitComposerMenu();
    refreshLocalModels();
  }
}

async function refreshLocalModels() {
  if (modelCatalogRequest) return modelCatalogRequest;
  modelCatalogRequest = (async () => {
    try {
      const catalog = await fetchJson('/api/models');
      modelOptions = Array.isArray(catalog.models) ? catalog.models : [];
      els.localModelOptions.replaceChildren();
      for (const model of modelOptions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'model-picker-item';
        button.dataset.modelOption = model.value;
        button.textContent = model.label;
        els.localModelOptions.appendChild(button);
      }
      els.modelCatalogStatus.dataset.i18n = catalog.available ? 'model.cache' : 'model.noCache';
      els.modelCatalogStatus.dataset.i18nParams = JSON.stringify({ count: modelOptions.length });
      refreshUi(els.modelCatalogStatus);
      els.modelCatalogStatus.title = catalog.source || '';
      renderSystemDefaults(catalog.defaults);
    } catch {
      els.modelCatalogStatus.dataset.i18n = 'model.readError';
      refreshUi(els.modelCatalogStatus);
    }
  })();
  try { await modelCatalogRequest; } finally { modelCatalogRequest = null; }
}

function serializeConversationTurn(turn, index = 0) {
  if (!turn || typeof turn !== 'object') {
    return null;
  }
  const user = String(turn.user || '').trim();
  const assistant = String(turn.assistant || '').trim();
  if (!user && !assistant && !turn.attachments?.length) {
    return null;
  }
  return {
    id: turn.id || `turn-${index + 1}`,
    run_id: Number.isFinite(turn.run_id) ? Number(turn.run_id) : null,
    submission_id: turn.submission_id || null,
    model: String(turn.model || '').trim(),
    title: normalizeConversationTitle(turn.title),
    interrupted: Boolean(turn.interrupted),
    failure: turn.failure && typeof turn.failure.message === 'string' ? { network:Boolean(turn.failure.network), message: turn.failure.message.slice(-4096), exit_code: turn.failure.exit_code ?? null } : null,
    user,
    assistant,
    attachments: persistedAttachments(turn.attachments),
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
    submission_id: pending.submission_id || null,
    started_at: started_at || undefined,
    keep,
    olderTurnsCount,
    compactedTurnCount,
    recentTurns,
    interrupted: Boolean(pending.interrupted),
    accepted: Boolean(pending.accepted),
    attachments: persistedAttachments(pending.attachments)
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
    viewer_session_id: typeof conversation?.viewer_session_id === 'string' && conversation.viewer_session_id ? conversation.viewer_session_id : newConversationId(),
    native_thread_id: nativeThreadId(conversation),
    title: normalizeConversationTitle(conversation?.title),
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
    viewer_session_id: serialized.viewer_session_id,
    native_thread_id: serialized.native_thread_id,
    title: serialized.title,
    compacted_summary: serialized.compacted_summary,
    compacted_turn_count: serialized.compacted_turn_count,
    turns: serialized.turns,
    pendingTurn: serialized.pending_turn || null
  };
}

function persistConversationForWorkspace(workspaceKey = state.conversationWorkspaceKey || currentWorkspaceStorageKey(), conversation = state.conversation) {
  const key = currentWorkspaceStorageKey(workspaceKey);
  const serialized = serializeConversationState(conversation);
  const store = readThreadStore();
  if (store.readError) return writeThreadStore(store);
  const existingKey = resolveWorkspaceStoreKey(store, key);
  const entry = store.workspaces[existingKey];
  if (existingKey && existingKey !== key) {
    delete store.workspaces[existingKey];
  }

  store.workspaces[key] = updateWorkspaceConversation(entry, serialized);
  return writeThreadStore(store);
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

  const initialLoad = !state.conversationWorkspaceKey;
  if (!initialLoad) {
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
  state.selectedConversationTurn = null;
  // A server-supplied default workspace needs the same pending-turn recovery
  // as one restored from the saved project picker on page load.
  state.conversation = nextConversation;
  if (!initialLoad) state.conversation.pendingTurn = null;
  renderConversationStatus();
}


function clearConversationMemory() {
  if (rejectBusySubmission()) return false;
  if (!persistConversationForWorkspace()) return false;
  const next = createEmptyConversationState();
  if (!persistConversationForWorkspace(state.conversationWorkspaceKey, next)) return false;
  state.conversation = next;
  state.selectedConversationTurn = null;
  renderConversationStatus();
  return true;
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
  if (!clearConversationMemory()) return;
  clearTerminalSessionView();
  els.task.value = '';
  state.attachments = [];
  renderAttachments();
  renderSlashHints();
  composerFeedback.clear();
  setNote(`Started a new local session for ${currentWorkdir() || 'current workspace'}.`);
}

const composerFeedback = mountComposerFeedback(document.querySelector('.input-composer-shell'));
const composerActions = document.querySelector('.composer-actions');
const contextWindow = mountContextWindow(composerActions);
// The composer is centered for new chats and bottom-aligned during a session.
// Fit the popovers to the space above it, including after alerts or a resize.
function fitComposerMenu() {
  if (!state.modelPickerOpen && !composerActions.querySelector('#contextWindow[open]')) return;
  const top = Math.max(0, els.inputWorkspace.getBoundingClientRect().top);
  const space = composerActions.getBoundingClientRect().top - top - 18;
  composerActions.style.setProperty('--composer-menu-height', Math.min(600, Math.max(100, space)) + 'px');
}
composerActions.querySelector('#contextWindow').addEventListener('toggle', fitComposerMenu);
new ResizeObserver(fitComposerMenu).observe(els.inputWorkspace);
window.addEventListener('resize', fitComposerMenu);
let serverNativeSession = null;
let contextPollPending = false;
const evidenceFor = createEvidenceReader(() => {
  renderContextWindow();
  if (state.appTab === 'visualization' && state.detailTab === 'context') renderEventDetail();
});
const meter = document.querySelector('#contextWindow');
meter.addEventListener('toggle', () => { if (meter.open) renderContextWindow(); });

function renderContextWindow() {
  const conversation = state.conversation;
  const events = conversationEvents();
  const pending = conversation.pendingTurn;
  if (pending?.run_id != null) {
    const request = events.findLast(event => event.runId === pending.run_id &&
      event.type === 'model.request' && !isSetup(event));
    const model = request?.payload?.request_body?.model || request?.payload?.model;
    if (typeof model === 'string' && model && model !== pending.model) {
      pending.model = model;
      const label = els.conversationThread.querySelector('.role-pending .conversation-bubble-meta');
      if (label) label.innerHTML = renderRoleLabel('assistant', model);
    }
  }
  const windowData = contextWindowState(events, {
    threadId: nativeThreadId(conversation),
    runId: conversation.pendingTurn?.run_id || conversation.turns.at(-1)?.run_id,
    model: conversation.pendingTurn?.model || conversation.turns.at(-1)?.model || els.model.value || state.systemDefaults?.model,
    models: modelOptions
  });
  if (windowData.model) windowData.modelLabel = modelDisplayName(windowData.model);
  const evidence = evidenceFor(events, (pending || conversation.turns.at(-1))?.run_id, meter.open);
  const retained = evidence?.ended ? null : previousTurnContext(events, conversation);
  const inputTurn = retained ? conversation.turns[retained.turn - 1] : pending || conversation.turns.at(-1);
  contextWindow.update(windowData, { events, threadId: nativeThreadId(conversation), runId: inputTurn?.run_id, retained,
    evidence: evidence?.ended && !retained ? evidence : null });
  refreshUi(document.querySelector('#contextWindow'));
}
async function refreshNativeContext() {
  const id = nativeThreadId(state.conversation);
  if (contextPollPending || !id || id !== serverNativeSession?.thread_id || document.hidden) return;
  contextPollPending = true;
  try {
    // This endpoint observes native token_count metadata; it never modifies a model request.
    await fetch(`/api/native-context?thread_id=${encodeURIComponent(id)}`, { cache: 'no-store' });
  } catch { /* A disconnected observer must not block the composer. */ }
  finally { contextPollPending = false; }
}
const contextPollTimer = setInterval(refreshNativeContext, 3000);
const archiveDownload = document.createElement('button');
archiveDownload.id = 'downloadLegacyArchive';
archiveDownload.type = 'button';
archiveDownload.className = 'archive-download';
archiveDownload.textContent = '导出旧对话备份';
try { archiveDownload.hidden = !localStorage.getItem(ARCHIVE_KEY); } catch { archiveDownload.hidden = true; }
els.nativeSessionNotice.after(archiveDownload);
archiveDownload.addEventListener('click', () => {
  try {
    const data = localStorage.getItem(ARCHIVE_KEY);
    if (!data) return;
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'codex-viewer-conversation-archives.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { setNote(String(error.message || error), true); }
});

function offerNativeConversation(retry) {
  const message = t('session.recoveryMessage');
  setNote(message, true);
  composerFeedback.show(message, { label: '保留旧记录，新建并发送', run() {
    if (rejectBusySubmission()) return;
    try {
      archiveConversation(localStorage, currentWorkdir(), serializeConversationState());
      archiveDownload.hidden = false;
    } catch (error) {
      setNote(`无法备份旧记录，未新建对话：${error.message}`, true);
      return;
    }
    if (!clearConversationMemory()) return;
    composerFeedback.clear();
    retry();
  } });
}

function renderSentAttachments(attachments) {
  if (!attachments?.length) return '';
  return `<ul class="conversation-attachments">${attachments.map((file) => `<li>${fileTreeIcon(file.original_name || file.name)}<span title="${escapeHtml(file.path)}">${escapeHtml(file.original_name || file.name)}</span></li>`).join('')}</ul>`;
}

function acceptSubmittedDraft() {
  const pending = state.conversation.pendingTurn;
  if (!pending) return;
  pending.accepted = true;
  if (pending.composer === 'task' && els.task.value === pending.draft) els.task.value = '';
  const ids = new Set((pending.attachments || []).map((file) => file.id));
  state.attachments = state.attachments.filter((file) => {
    if (!ids.has(file.id)) return true;
    if (file.preview_url) URL.revokeObjectURL(file.preview_url);
    return false;
  });
  renderAttachments();
  renderSlashHints();
  composerFeedback.clear();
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
  const empty = !turnCount && !state.conversation.pendingTurn && !state.conversation.compacted_summary && !nativeThreadId(state.conversation);
  els.inputWorkspace.dataset.empty = String(empty);
  const pending = state.conversation.pendingTurn ? ` · ${t('session.running')}` : '';
  const compactText = compacted > 0 ? ` · ${t('session.compacted', { count: compacted })}` : '';
  els.conversationStatus.textContent = empty ? state.conversation.title || t('session.new') : `${state.conversation.title || t('session.local')} · ${t('session.turns', { count: turnCount })}${compactText}${pending}`;
  const threadId = nativeThreadId(state.conversation);
  els.nativeSessionNotice.textContent = threadId ? t('session.native', { id: threadId })
    : t(needsNativeSession(state.conversation) ? 'session.legacy' : 'session.managed');
  els.nativeSessionNotice.dataset.legacy = String(needsNativeSession(state.conversation));
  els.nativeSessionNotice.title = threadId || '';
  renderThreadList();
  renderConversationThread();
  renderContextWindow();
  persistConversationForWorkspace(state.conversationWorkspaceKey || currentWorkspaceStorageKey(), state.conversation);
  renderHistoryList();
  syncConversationTrace();
}

function traceEvents() {
  return state.traceScope === 'all' ? state.events : conversationEvents();
}

// The inspector's "all captures" filter must never broaden a conversation's evidence.
function conversationEvents() {
  const conversation = state.conversation;
  const key = JSON.stringify([conversation.viewer_session_id, nativeThreadId(conversation),
    conversation.turns.map(turn => [turn.run_id, turn.submission_id]),
    conversation.pendingTurn?.run_id, conversation.pendingTurn?.submission_id]);
  const cache = state.traceCache;
  if (cache?.events === state.events && cache.length === state.events.length && cache.last === state.events.at(-1) && cache.key === key) return cache.value;
  const value = conversationTraceEvents(state.events, conversation);
  state.traceCache = { events: state.events, length: state.events.length, last: state.events.at(-1), key, value };
  return value;
}

function resetTraceSelection() {
  state.selectedEventId = latestSurfacedEvent(traceEvents())?.id || null;
  state.contextRendered = null;
  state.contextInspection = null;
  state.contextQuery = '';
  state.contextNode = 'overview';
  state.contextView = 'all';
  state.contextScope = 'linked';
  state.contextJsonState = { mode: 'tree', openPaths: null };
  state.timelineGroupsOpen = {};
  state.search = '';
  state.filter = 'all';
  els.traceSearch.value = '';
  els.followEvents.checked = true;
  for (const button of document.querySelectorAll('.filter')) button.classList.toggle('active', button.dataset.filter === 'all');
}

function renderTraceIdentity() {
  els.runTitle.hidden = state.traceScope === 'all' || !state.conversation.title;
  els.runTitle.textContent = state.traceScope === 'all' ? t('trace.allCaptures') : state.conversation.title || t('trace.currentConversation');
  els.runSubtitle.textContent = state.traceScope === 'all' ? t('trace.allCapturesHint') : nativeThreadId(state.conversation) || t('trace.newConversationHint');
}

function syncConversationTrace() {
  const key = `${state.conversationWorkspaceKey}:${state.conversation.viewer_session_id}`;
  if (state.traceConversationKey !== key) {
    state.traceConversationKey = key;
    state.traceScope = 'conversation';
    document.querySelector('#traceSessionScope').value = 'conversation';
    resetTraceSelection();
  }
  renderTraceIdentity();
  renderEventList();
  renderEventDetail();
  renderRunError();
}

function renderProjectIdentity() {
  const path = currentWorkdir();
  els.projectName.textContent = projectName(path);
  els.projectName.title = path || '选择本地项目目录';
  els.copyProjectPath.disabled = !path;
}

function bindProjectPicker() {
  const isBusy = () => state.startPending || state.runnerState === 'running' || state.mirrorPending;
  projectPicker = createProjectPicker({
    dialog: els.projectPicker,
    getCurrentPath: currentWorkdir,
    isBusy,
    loadDirectory: (cwd, { signal }) => fetchJson(`/api/workspace/tree?${new URLSearchParams({ cwd })}`, { signal }),
    copyText: writeClipboardText,
    async onSelect(cwd, { signal }) {
      if (isBusy()) throw new Error('任务运行中不能切换工作目录，请先停止或等待完成。');
      const { workspace } = await fetchJson(`/api/workspace/check?${new URLSearchParams({ cwd })}`, { signal });
      if (signal.aborted) return;
      if (isBusy()) throw new Error('任务已开始运行，未切换工作目录。');
      if (!workspace?.exists || !workspace?.isDirectory) throw new Error(workspace?.blocker || '请选择有效的文件夹。');
      clearTimeout(state.workspaceCheckTimer);
      state.workspaceCheckGeneration++;
      els.workdir.value = workspace.cwd;
      let saved = true;
      try { localStorage.setItem(WORKDIR_STORAGE_KEY, workspace.cwd); } catch { saved = false; }
      switchConversationWorkspace({ cwd: workspace.cwd });
      renderProjectIdentity();
      renderWorkspaceGuard(workspace);
      refreshWorkspaceTree({ silent: true }).catch(() => {});
      els.projectPathStatus.textContent = saved ? '已切换工作目录，刷新页面后仍会保留。' : '目录已切换，但浏览器不允许保存此选择。';
    },
  });
  els.openProjectDirectory.addEventListener('click', () => projectPicker.open());
  els.copyProjectPath.addEventListener('click', async () => {
    const path = currentWorkdir();
    if (!path) return;
    try {
      await writeClipboardText(path);
      els.projectPathStatus.textContent = '已复制工作目录的完整路径。';
    } catch {
      els.projectPathStatus.textContent = '复制失败，请打开文件夹窗口，在地址栏中手动复制路径。';
    }
  });
}

function renderThreadList() {
  if (!els.threadList) return;
  renderProjectIdentity();
  els.sessionNavTitle.textContent = state.conversation.title || t('session.current');
  els.sessionNavTitle.title = state.conversation.title || t('session.current');
  const navigation = renderSessionNavigation({
    turns: state.conversation.turns,
    pendingTurn: state.conversation.pendingTurn,
    compactedSummary: state.conversation.compacted_summary,
    collapsed: state.threadsCollapsed,
    selectedTurn: state.selectedConversationTurn,
  });
  els.threadList.innerHTML = navigation.html;
  els.sessionTurnCount.textContent = `${navigation.count} 轮`;
  setThreadsCollapsed(state.threadsCollapsed);
}

function historyIsBusy() {
  return state.startPending || state.runnerState === 'running' || Boolean(state.conversation.pendingTurn);
}

function currentHistoryEntry(store) {
  return store.workspaces[resolveWorkspaceStoreKey(store, state.conversationWorkspaceKey || currentWorkspaceStorageKey())];
}

function renderHistoryList() {
  const store = readThreadStore();
  const records = historyRecords(currentHistoryEntry(store));
  els.historyCount.textContent = String(records.length);
  if (store.readError) {
    els.historyList.textContent = store.readError;
    return;
  }
  els.historyList.innerHTML = renderConversationHistory(records, { activeId: state.conversation.viewer_session_id, busy: historyIsBusy() });
}

function openHistoryConversation(id) {
  if (id === state.conversation.viewer_session_id) return;
  if (historyIsBusy()) { setNote(t('history.busy'), true); return; }
  if (!persistConversationForWorkspace()) return;
  const record = historyRecords(currentHistoryEntry(readThreadStore())).find((entry) => entry.id === id);
  if (!record) { setNote(t('history.notFound'), true); return; }
  const next = hydrateConversationState(record.conversation);
  if (!persistConversationForWorkspace(state.conversationWorkspaceKey, next)) return;
  state.conversation = next;
  state.selectedConversationTurn = null;
  composerFeedback.clear();
  renderConversationStatus();
  // Switching views never submits a prompt; drafts and attachments stay in the composer.
  setNote(t('history.opened'));
}

function openConversationRename(turnId = null) {
  const turn = turnId == null ? null : state.conversation.turns[Number(turnId) - 1];
  if (turnId != null && !turn) return;
  state.renameTarget = { conversation: state.conversation, turn, turnId };
  els.renameDialogTitle.textContent = turn ? `重命名第 ${turnId} 轮` : '重命名会话';
  els.renameInput.value = turn ? normalizeConversationTitle(conversationTurnTitle(turn)) : state.conversation.title || '';
  els.renameInput.placeholder = turn ? '留空恢复消息摘要' : '留空恢复默认名称';
  els.renameDialog.showModal();
  els.renameInput.focus();
  els.renameInput.select();
}

function saveConversationName(event) {
  event.preventDefault();
  const target = state.renameTarget;
  if (!target || target.conversation !== state.conversation || (target.turn && !state.conversation.turns.includes(target.turn))) {
    els.renameDialog.close();
    setNote('会话已变化，请重新选择要命名的条目。', true);
    return;
  }
  (target.turn || state.conversation).title = normalizeConversationTitle(els.renameInput.value);
  els.renameDialog.close();
  const scrollTop = els.conversationThread.scrollTop;
  renderConversationStatus();
  els.conversationThread.scrollTop = scrollTop;
  const trigger = target.turn ? els.threadList.querySelector(`[data-rename-turn="${target.turnId}"]`) : els.renameSession;
  trigger?.focus({ preventScroll: true });
}

function navigateConversationTurn(id) {
  const selector = id === 'memory' ? '.conversation-memory-card'
    : id === 'pending' ? '.conversation-turn.pending, .conversation-memory-card.pending'
    : /^\d+$/.test(id) ? `[data-turn-index="${Number(id)}"]` : null;
  const target = selector && els.conversationThread.querySelector(selector);
  if (!target) return;
  state.selectedConversationTurn = id;
  for (const button of els.threadList.querySelectorAll('[data-session-turn]')) {
    button.setAttribute('aria-current', String(button.dataset.sessionTurn === id));
  }
  if (window.matchMedia('(max-width: 760px)').matches) {
    document.querySelector('.workspace-directory').open = false;
  }
  target.tabIndex = -1;
  target.scrollIntoView({ block: 'start', behavior: 'auto' });
  target.focus({ preventScroll: true });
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
    els.conversationThread.innerHTML = `<div class="empty-hint">${t('session.empty')}</div>`;
    scrollConversationThreadToBottom();
    return;
  }

  const blocks = [];
  const evidence = conversationEvents();

  if (compactedSummary) {
    blocks.push(`
      <article class="conversation-memory-card">
        <div class="conversation-memory-head">
          <span class="conversation-memory-label">压缩摘要</span>
          <span class="conversation-memory-meta">${escapeHtml(
            `来自 ${Number(state.conversation.compacted_turn_count || 0)} 轮历史消息`
          )}</span>
        </div>
        <div class="conversation-memory-body">${escapeHtml(compactedSummary)}</div>
      </article>
    `);
  }

  for (const [index, turn] of turns.entries()) {
    const turnLabel = t('session.turn', { count: index + 1 });
    const modelLabel = String(turn?.model || '').trim();
    const assistantText = String(turn?.assistant || '').trim() || cliAnswer(evidence, turn.run_id) || capturedAssistantText(evidence, turn.run_id);
    const failure = turn.interrupted ? null : turn.failure || conversationFailure(evidence, turn.run_id);
    const diagnostic = compactDiagnostic(failure?.message);
    blocks.push(`
      <article class="conversation-turn" data-turn-index="${index + 1}">
        <div class="conversation-turn-head">
          <span class="conversation-turn-label">${escapeHtml(turnLabel)}</span>
          ${turn.title ? `<span class="conversation-turn-meta" title="${escapeHtml(turn.title)}">${escapeHtml(turn.title)}</span>` : ''}
        </div>
        <div class="conversation-bubble-row is-user">
          <div class="conversation-bubble role-user">
            <div class="conversation-bubble-meta">${renderRoleLabel('user')}</div>
            <div class="conversation-bubble-text">${renderMarkdownHtml(turn.user)}</div>
            ${renderSentAttachments(turn.attachments)}
          </div>
        </div>
        <div data-tool-activity-run="${escapeHtml(turn.run_id)}">${renderToolActivity(evidence, turn.run_id)}</div>
        ${
          assistantText || turn.interrupted
            ? `
                <div class="conversation-bubble-row is-assistant">
                  <div class="conversation-bubble role-assistant">
                    <div class="conversation-bubble-meta">${renderRoleLabel('assistant', modelLabel)}</div>
                    <div class="conversation-bubble-text">${renderMarkdownHtml(assistantText)}</div>
                    ${turn.interrupted ? `<p class="conversation-interrupted" role="status">${t('session.stopped')}</p>` : ''}
                  </div>
                </div>
              `
            : ''
        }
        ${failure || (!assistantText && !turn.interrupted) ? `<section class="conversation-failure" role="status"><strong>${t(failure?.network ? 'run.network' : failure ? 'session.failed' : 'session.noReply')}</strong><p>${failure ? escapeHtml(diagnostic.summary) : t('session.noReplyHint')}</p>${failure ? `<details class="run-diagnostic"><summary>${t('run.details')}</summary><pre>${escapeHtml(diagnostic.detail)}</pre><button type="button" data-copy-error>${t('run.copy')}</button></details>` : ''}<button type="button" data-restore-turn="${index}">${t('session.restoreInput')}</button></section>` : ''}
      </article>
    `);
  }

  if (pendingTurn && (pendingTurn.user || pendingTurn.attachments?.length)) {
    if (pendingTurn.kind === 'compact') {
      blocks.push(`
        <article class="conversation-memory-card pending">
          <div class="conversation-memory-head">
            <span class="conversation-memory-label">正在压缩上下文</span>
            <span class="conversation-memory-meta">${escapeHtml(
              `保留最近 ${Number(pendingTurn.keep || 0)} 轮原文`
            )}</span>
          </div>
          <div class="conversation-memory-body">${escapeHtml(
            `正在调用模型压缩 ${Number(pendingTurn.olderTurnsCount || 0)} 轮历史消息。`
          )}</div>
        </article>
      `);
      els.conversationThread.innerHTML = blocks.join('');
      scrollConversationThreadToBottom();
      return;
    }

    const pendingText = pendingTurn.appText || (pendingTurn.run_id ? capturedAssistantText(evidence, pendingTurn.run_id) : '');
    blocks.push(`
      <article class="conversation-turn pending">
        <div class="conversation-turn-head">
          <span class="conversation-turn-label">${state.stopPending ? t('composer.stopping') : t('session.running')}</span>
        </div>
        <div class="conversation-bubble-row is-user">
          <div class="conversation-bubble role-user">
            <div class="conversation-bubble-meta">${renderRoleLabel('user')}</div>
            <div class="conversation-bubble-text">${renderMarkdownHtml(pendingTurn.user)}</div>
            ${renderSentAttachments(pendingTurn.attachments)}
          </div>
        </div>
        <div class="conversation-bubble-row is-assistant">
          <div class="conversation-bubble role-assistant role-pending">
            <div class="conversation-bubble-meta">${renderRoleLabel('assistant', pendingTurn.model)}</div>
            <div class="conversation-bubble-text${pendingText ? '' : ' conversation-bubble-placeholder'}">${pendingText ? renderMarkdownHtml(pendingText) : t('session.waiting')}</div>
          </div>
        </div>
        <div data-tool-activity-run="${escapeHtml(pendingTurn.run_id)}">${renderToolActivity(evidence, pendingTurn.run_id)}</div>
      </article>
    `);
  }

  els.conversationThread.innerHTML = blocks.join('');
  refreshUi(els.conversationThread);
  scrollConversationThreadToBottom();
}

function updatePendingReply() {
  if (state.pendingReplyFrame) return;
  state.pendingReplyFrame = requestAnimationFrame(() => {
    state.pendingReplyFrame = null;
    const pending = state.conversation.pendingTurn;
    const target = els.conversationThread.querySelector('.role-pending .conversation-bubble-text');
    if (!target || !pending?.run_id) return;
    const text = pending.appText || capturedAssistantText(conversationEvents(), pending.run_id);
    if (!text) return;
    const follow = els.conversationThread.scrollTop + els.conversationThread.clientHeight >= els.conversationThread.scrollHeight - 60;
    target.classList.remove('conversation-bubble-placeholder');
    target.innerHTML = renderMarkdownHtml(text);
    if (follow) scrollConversationThreadToBottom();
  });
}

function updateToolActivity(runId) {
  const evidence = conversationEvents();
  for (const container of els.conversationThread.querySelectorAll('[data-tool-activity-run]')) {
    if (container.dataset.toolActivityRun !== String(runId)) continue;
    const states = new Map([...container.querySelectorAll('[data-tool-detail]')].map((node) => [node.dataset.toolDetail, node.open]));
    const scroll = els.conversationThread.scrollTop;
    const follow = scroll + els.conversationThread.clientHeight >= els.conversationThread.scrollHeight - 60;
    container.innerHTML = renderToolActivity(evidence, runId);
    refreshUi(container);
    for (const node of container.querySelectorAll('[data-tool-detail]')) if (states.has(node.dataset.toolDetail)) node.open = states.get(node.dataset.toolDetail);
    if (follow) scrollConversationThreadToBottom();
    else els.conversationThread.scrollTop = scroll;
  }
}

function renderSystemDefaults(defaults) {
  state.systemDefaults = defaults && typeof defaults === 'object' ? defaults : null;
  const systemModel = String(state.systemDefaults?.model || '').trim();
  if (systemModel) {
    els.model.placeholder = systemModel;
  }
  renderModelPickerState();
  renderContextWindow();
}

function currentModelValue() {
  return String(els.model.value || '').trim();
}

function applyModelSelection(value) {
  const requested = String(value || '').trim();
  const normalized =
    requested.toLowerCase() === 'default' || requested.toLowerCase() === 'system'
      ? ''
      : requested;

  els.model.value = normalized;
  state.modelTouched = Boolean(els.model.value.trim());
  renderModelPickerState();
  renderContextWindow();
  return normalized;
}

function extractLatestTurnArtifacts(runId) {
  const runEvents = conversationEvents().filter(entry => entry.runId === runId);
  if (!runEvents.length) return { assistant: '', tools: [] };
  const rounds = buildResponseFlow(runEvents.at(-1), runEvents);
  const latest = rounds.at(-1);
  // The CLI final answer takes precedence over commentary and duplicate wire snapshots.
  const assistant = cliAnswer(runEvents, runId) || capturedAssistantText(runEvents, runId) ||
    rounds.findLast(round => !round.response?.errorEvent && round.response?.texts?.length)?.response.texts.join('\n\n').trim() || '';
  if (!latest) return { assistant, tools: [] };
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

  if (['stopped','interrupted'].includes(status.outcome)) pending.interrupted = true;
  const force = Boolean(options?.force);
  const terminal = isPendingTerminalState(status);
  const terminalState = String(status?.state || '').trim().toLowerCase() || 'stopped';
  if (!pending.run_id && !force && !terminal) return false;

  const artifacts = pending.run_id ? extractLatestTurnArtifacts(pending.run_id) : { assistant: '', tools: [] };
  const partial = pending.interrupted && pending.run_id ? pending.appText || capturedAssistantText(conversationEvents(), pending.run_id) : '';
  const assistant = partial || artifacts.assistant;
  const failure = conversationFailure(conversationEvents(), pending.run_id, status);
  if (pending.kind === 'compact') {
    if (assistant && !pending.interrupted && !terminal) {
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

  if (assistant || terminal || force) {
    state.conversation.turns = [
      ...state.conversation.turns,
      {
        id: pending.run_id ? `turn-${pending.run_id}` : `turn-${Date.now()}`,
        run_id: pending.run_id,
        submission_id: pending.submission_id || null,
        model: pending.model || String(els.model.value || '').trim() || String(state.systemDefaults?.model || ''),
        user: pending.user,
        attachments: pending.attachments || [],
        assistant,
        failure,
        interrupted: Boolean(pending.interrupted || terminalState === 'stopped'),
        tools: artifacts.tools || []
      }
    ];
  } else {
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
    setNote('不再模拟压缩历史。Codex 会原生管理上下文；手动 /compact 请在接入代理的原生终端使用。', true);
    return true;
  }

  if (slash.command === '/clear' || slash.command === '/reset') {
    if (!clearConversationMemory()) return true;
    els.task.value = '';
    renderSlashHints();
    setNote('下一条消息将创建新的原生 Codex 会话，已捕获请求仍保留。');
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
  if (isError) composerFeedback.show(compactDiagnostic(text).summary);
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
  state.workspaceTreeGeneration++;
  state.workspaceTreeEntries = new Map();
  state.workspaceTreeLoaded = new Set();
  state.workspaceTreeExpanded = new Set(['']);
  state.workspaceTreeLoading = new Set();
  state.workspaceTreeErrors = new Map();
  state.workspaceTreeTruncated = new Set();
  state.workspaceTreeSelected = null;
  if (clearRoot) {
    state.workspaceTreeRoot = '';
  }
}

function renderWorkspaceTree() {
  if (!els.workspaceTree) {
    return;
  }
  renderProjectIdentity();

  const root = String(state.workspaceTreeRoot || currentWorkdir() || '').trim();
  if (!root) {
    els.workspaceTree.innerHTML = '<div class="empty-hint">请先选择项目目录。</div>';
    els.workspaceTreeCount.textContent = '未选择项目';
    els.workspaceTreeRefresh.disabled = true;
    els.workspaceTreeCollapse.disabled = true;
    els.workspaceTreeCollapse.title = '请先选择项目目录';
    els.workspaceTreeCollapse.setAttribute('aria-label', '请先选择项目目录');
    els.workspaceTreeCollapse.setAttribute('aria-expanded', 'false');
    els.workspaceTreeSelection.textContent = '';
    els.workspaceTreeSelection.title = '';
    return;
  }
  const active = els.workspaceTree.contains(document.activeElement) ? document.activeElement : null;
  const focus = active?.closest('[data-workspace-relative]')?.dataset.workspaceRelative ?? active?.closest('[data-workspace-retry]')?.dataset.workspaceRetry;
  const scrollTop = els.workspaceTree.scrollTop;
  els.workspaceTree.innerHTML = renderFileTree({
    root, entries: state.workspaceTreeEntries, expanded: state.workspaceTreeExpanded,
    loading: state.workspaceTreeLoading, errors: state.workspaceTreeErrors,
    truncated: state.workspaceTreeTruncated, selected: state.workspaceTreeSelected,
  });
  els.workspaceTree.scrollTop = scrollTop;
  if (focus != null) [...els.workspaceTree.querySelectorAll('[data-workspace-relative]')].find((button) => button.dataset.workspaceRelative === focus)?.focus({ preventScroll: true });
  const entries = state.workspaceTreeEntries.get('') || [];
  const folders = entries.filter((entry) => entry.type === 'directory').length;
  els.workspaceTreeCount.textContent = state.workspaceTreeLoading.has('') ? '正在读取…' : state.workspaceTreeErrors.has('') ? '目录读取失败' : `${folders} 个目录 · ${entries.length - folders} 个文件`;
  els.workspaceTreeRefresh.disabled = state.workspaceTreeLoading.has('');
  const toggle = fileTreeToggleState(state.workspaceTreeExpanded);
  els.workspaceTreeCollapse.disabled = false;
  els.workspaceTreeCollapse.title = toggle.label;
  els.workspaceTreeCollapse.setAttribute('aria-label', toggle.label);
  els.workspaceTreeCollapse.setAttribute('aria-expanded', String(toggle.open));
  els.workspaceTreeCollapse.innerHTML = toggle.icon;
  const selected = state.workspaceTreeSelected;
  els.workspaceTreeSelection.textContent = selected == null ? '展开目录，选择文件可查看相对路径。' : selected || projectName(root);
  els.workspaceTreeSelection.title = selected == null ? '' : selected || root;
  els.workspaceTreeSelection.classList.toggle('has-selection', selected != null);
}

async function loadWorkspaceTree(relative = '', { silent = true } = {}) {
  const cwd = currentWorkdir();
  if (!cwd) {
    clearWorkspaceTreeState({ clearRoot: true });
    renderWorkspaceTree();
    return;
  }

  const normalizedRelative = normalizeWorkspaceRelative(relative);
  const generation = state.workspaceTreeGeneration;
  if (state.workspaceTreeLoading.has(normalizedRelative)) {
    return;
  }

  state.workspaceTreeLoading.add(normalizedRelative);
  state.workspaceTreeErrors.delete(normalizedRelative);
  renderWorkspaceTree();

  try {
    const query = new URLSearchParams();
    query.set('cwd', cwd);
    if (normalizedRelative) {
      query.set('relative', normalizedRelative);
    }

    const payload = await fetchJson(`/api/workspace/tree?${query.toString()}`);
    if (generation !== state.workspaceTreeGeneration || cwd !== currentWorkdir()) return;
    const payloadRelative = normalizeWorkspaceRelative(payload?.relative || '');
    const entries = Array.isArray(payload?.entries) ? payload.entries : [];

    state.workspaceTreeRoot = String(payload?.root || cwd).trim();
    state.workspaceTreeEntries.set(payloadRelative, entries);
    state.workspaceTreeLoaded.add(payloadRelative);
    if (payload.truncated) state.workspaceTreeTruncated.add(payloadRelative);
    else state.workspaceTreeTruncated.delete(payloadRelative);
  } catch (error) {
    if (generation !== state.workspaceTreeGeneration || cwd !== currentWorkdir()) return;
    state.workspaceTreeErrors.set(normalizedRelative, String(error.message || error));
    if (!silent) {
      setNote(String(error.message || error), true);
    }
  } finally {
    if (generation === state.workspaceTreeGeneration && cwd === currentWorkdir()) {
      state.workspaceTreeLoading.delete(normalizedRelative);
      renderWorkspaceTree();
    }
  }
}

function refreshWorkspaceTree({ silent = true } = {}) {
  clearWorkspaceTreeState({ clearRoot: true });
  renderWorkspaceTree();
  return loadWorkspaceTree('', { silent });
}

function handleWorkspaceTreeClick(event) {
  const retry = event.target.closest('[data-workspace-retry]');
  if (retry) {
    loadWorkspaceTree(retry.dataset.workspaceRetry).catch(() => {});
    return;
  }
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

  renderWorkspaceTree();
}

function handleWorkspaceTreeKeydown(event) {
  const button = event.target.closest('[data-workspace-relative]');
  if (!button || event.altKey || event.ctrlKey || event.metaKey) return;
  const buttons = [...els.workspaceTree.querySelectorAll('[data-workspace-relative]')];
  const index = buttons.indexOf(button);
  const relative = button.dataset.workspaceRelative;
  let target;
  if (event.key === 'ArrowDown') target = buttons[Math.min(index + 1, buttons.length - 1)];
  else if (event.key === 'ArrowUp') target = buttons[Math.max(index - 1, 0)];
  else if (event.key === 'Home') target = buttons[0];
  else if (event.key === 'End') target = buttons.at(-1);
  else if (event.key === 'ArrowRight' && button.dataset.workspaceType === 'directory') {
    if (button.getAttribute('aria-expanded') === 'false') button.click();
    else target = button.nextElementSibling?.querySelector('[data-workspace-relative]');
  } else if (event.key === 'ArrowLeft') {
    if (button.getAttribute('aria-expanded') === 'true') button.click();
    else target = buttons.find((entry) => entry.dataset.workspaceRelative === relative.split('/').slice(0, -1).join('/'));
  } else return;
  event.preventDefault();
  target?.focus();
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
  state.uploadPending = state.attachments.some((entry) => entry.status === 'uploading');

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
      thumb.innerHTML = fileTreeIcon(attachment.original_name || attachment.name);
      const label = document.createElement('span');
      label.textContent = attachmentTypeLabel(attachment);
      thumb.appendChild(label);
    }

    const body = document.createElement('div');
    body.className = 'attachment-body';

    const title = document.createElement('div');
    title.className = 'attachment-title';
    title.textContent = attachment.original_name || attachment.name || 'attachment';
    title.title = title.textContent;

    const meta = document.createElement('div');
    meta.className = 'attachment-meta';
    meta.textContent = [attachmentTypeLabel(attachment), formatBytes(attachment.size), attachmentDeliveryLabel(attachment)].join(' · ');
    meta.title = attachment.path || '';

    body.appendChild(title);
    body.appendChild(meta);
    if (attachment.path) {
      const location = document.createElement('details');
      location.className = 'attachment-location';
      const summary = document.createElement('summary');
      summary.textContent = t('attachment.location');
      const detail = document.createElement('p');
      detail.textContent = `${attachment.path}\n${t(attachment.kind === 'image' ? 'attachment.imageDelivery' : 'attachment.fileDelivery')}`;
      location.append(summary, detail);
      body.appendChild(location);
    }

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ghost mini attachment-remove';
    remove.textContent = '移除';
    remove.setAttribute('aria-label', `移除 ${title.textContent}`);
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
  setNote(`正在上传 ${files.length} 个附件…`);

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
    state.attachments = mergeAttachmentBatch(state.attachments, pending, uploaded);
    const issue = attachmentSubmissionError(state.attachments);
    setNote(issue || `已保存 ${uploaded.length} 个附件，将随下一次任务交给 Codex。`, Boolean(issue));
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
    renderAttachments();
    els.attachmentInput.value = '';
    els.imageInput.value = '';
    els.fileInput.value = '';
  }
}

function setWorkspaceGuardState(kind) {
  els.workspaceGuard.dataset.state = kind;
  els.workspaceGuardBadge.textContent = { ready: '就绪', blocked: '不可用', checking: '检查中' }[kind] || kind;
}

function renderWorkspaceGuard(workspace) {
  state.workspace = workspace || null;

  if (!workspace) {
    setWorkspaceGuardState('checking');
    els.workspaceGuardTitle.textContent = '检查项目目录';
    els.workspaceGuardText.textContent = '正在检查当前工作目录是否可直接运行 Codex...';
    els.workspaceGuardPath.textContent = '';
    els.mirrorWorkspace.hidden = true;
    els.mirrorWorkspace.disabled = true;
    els.recheckWorkspace.disabled = false;
    return;
  }

  const blocked = workspace.ok !== true;
  setWorkspaceGuardState(blocked ? 'blocked' : 'ready');
  els.workspaceGuardTitle.textContent = blocked ? '项目目录不可用' : '项目已就绪';
  els.workspaceGuardText.textContent = blocked
    ? workspace.blocker || '当前工作目录暂时不可用。'
    : '当前工作目录可用于运行 Codex。';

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
  els.workspaceGuardTitle.textContent = '检查项目目录';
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

async function refreshWorkspaceCheck({ silent = false, cwd, autoMirror = false } = {}) {
  const target = String(cwd || currentWorkdir() || '').trim();
  const generation = ++state.workspaceCheckGeneration;
  renderWorkspaceGuard(null);

  try {
    const query = target ? `?cwd=${encodeURIComponent(target)}` : '';
    const payload = await fetchJson(`/api/workspace/check${query}`);
    if (generation !== state.workspaceCheckGeneration) return;
    const workspace = payload.workspace || null;
    renderWorkspaceGuard(workspace);
    if (autoMirror && await maybeAutoMirrorWorkspace(workspace, { requestedCwd: target, silent })) {
      return;
    }
    if (!silent && payload.workspace?.ok) {
      setNote(`Workspace ready: ${payload.workspace.cwd}`);
    }
  } catch (error) {
    if (generation !== state.workspaceCheckGeneration) return;
    setWorkspaceGuardState('blocked');
    els.workspaceGuardTitle.textContent = '项目目录不可用';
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
  projectPicker?.sync();
  renderHistoryList();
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
      try { localStorage.setItem(WORKDIR_STORAGE_KEY, mirrorPath); } catch { /* Storage is optional. */ }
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
    projectPicker?.sync();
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
  if (!online) {
    renderProxyIndicator('offline');
    showApproval(null);
  }
  els.socketBadge.textContent = `socket: ${online ? 'online' : 'offline'}`;
  els.socketBadge.className = online ? 'pill online' : 'pill offline';
  if (!online) state.stopPending = false;
  renderRunControls();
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

    if (state.wsPongTimer) return;
    state.wsPongTimer = setTimeout(() => {
      try {
        state.ws?.close();
      } catch {
        // ignore
      }
    }, 15000);
    send({type:'ping'});
  }, 10000);
}

function setRunnerState(status) {
  const runner = status?.state || 'idle';
  state.runnerState = runner;
  state.startPending = false;
  if (runner !== 'running') state.stopPending = false;
  renderRunControls();
  const transport = status?.transport || '-';
  els.stateBadge.textContent = `state: ${status.outcome || runner}`;
  els.transportBadge.textContent = `transport: ${transport}`;
}

function renderRunControls() {
  const control = runControlState({ ...state, connected: state.snapshotReady && state.ws?.readyState === WebSocket.OPEN });
  const { busy } = control;
  els.runTask.disabled = control.disabled;
  els.start.disabled = busy || !state.snapshotReady;
  els.newSession.disabled = busy;
  els.stop.disabled = !busy || control.disabled;
  els.runTask.dataset.action = control.action;
  els.runTask.title = control.title;
  els.runTask.setAttribute('aria-label', busy ? control.label === '停止' ? '停止生成' : control.label : control.label);
  els.runTask.innerHTML = `${busy ? '<span class="composer-stop-icon" aria-hidden="true"></span>' : ''}<span>${control.label}</span>`;
  els.composerHint.textContent = busy ? state.stopPending ? '正在停止当前任务…' : '生成中 · 可随时停止' : `${navigator.platform.toLowerCase().includes('mac') ? 'Cmd' : 'Ctrl'} + Enter 发送`;
  projectPicker?.sync();
}

function stopCurrentRun() {
  if ((!state.startPending && state.runnerState !== 'running') || state.stopPending) return;
  const target = state.startPending ? { submission_id: state.submissionId } : { runId: state.activeRunId };
  if (!send({ type: 'stop', ...target })) {
    setNote('连接已断开，恢复连接后可停止任务。', true);
    return;
  }
  state.stopPending = true;

  renderRunControls();
  renderConversationStatus();
  setNote('正在停止当前任务，已收到的内容会保留。');
}

function rejectBusySubmission() {
  if (!state.startPending && state.runnerState !== 'running') return false;
  setNote('任务正在运行，请等待完成或点击停止。', true);
  return true;
}

function renderProxyIndicator(status) {
  els.proxyConnect.dataset.status = status;
  if (status === 'offline') {
    delete els.proxyConnect.dataset.baseUrl;
    showProxyCommand('', 'proxy.unavailable');
  }
  const indicator = document.querySelector('#proxyIndicator');
  indicator.dataset.i18n = 'proxy.' + status;
  indicator.textContent = t(indicator.dataset.i18n);
}

function showProxyCommand(command, fallbackKey) {
  els.copyProxyCommand.disabled = !command;
  els.proxyConnectCommand.dataset.placeholder = command ? '' : fallbackKey;
  els.proxyConnectCommand.textContent = command || t(fallbackKey);
  document.querySelector('#proxyCopyStatus').textContent = '';
}

function renderProxy(proxy) {
  renderProxyIndicator(!proxy?.enabled ? 'offline' : proxy.upstream_state === 'error' ? 'degraded' : 'online');
  if (proxy?.enabled && proxy.base_url && els.proxyConnect.dataset.baseUrl !== proxy.base_url) {
    els.proxyConnect.dataset.baseUrl = proxy.base_url;
    showProxyCommand('', 'proxy.loading');
    fetchJson('/api/proxy/connection').then((connection) => {
      if (els.proxyConnect.dataset.baseUrl === proxy.base_url) showProxyCommand(connection.command, 'proxy.unavailable');
    }).catch(() => {
      if (els.proxyConnect.dataset.baseUrl !== proxy.base_url) return;
      delete els.proxyConnect.dataset.baseUrl;
      showProxyCommand('', 'proxy.retry');
    });
  }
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
  if (state.appTab === 'visualization') {
    renderEventList();
    renderEventDetail();
  }
  renderRunError();
  revealSelectedContextRequest();
}

function revealSelectedContextRequest() {
  const list = els.contextInspector.querySelector('.cx-call-list');
  const selected = list?.querySelector('[aria-pressed="true"]');
  if (!selected || !list.clientHeight) return;
  const viewport = list.getBoundingClientRect();
  const item = selected.getBoundingClientRect();
  if (item.top < viewport.top) list.scrollTop += item.top - viewport.top;
  else if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom;
  if (item.left < viewport.left) list.scrollLeft += item.left - viewport.left;
  else if (item.right > viewport.right) list.scrollLeft += item.right - viewport.right;
}

function renderViewerTabState() {
  const active = normalizeViewerTab(state.viewerTab);
  document.body.dataset.viewerTab = active;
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
  if (state.viewerTab === 'request') setDetailTab('context');
  renderViewerTabState();
  if (state.viewerTab === 'timeline') renderEventList();
  if (state.viewerTab !== 'terminal') renderEventDetail();
  revealSelectedContextRequest();
}

function normalizeDetailTab(value) {
  const tab = String(value || 'overview').trim().toLowerCase();
  return ['context', 'overview', 'request', 'response', 'protocol', 'json'].includes(tab) ? tab : 'context';
}

function renderDetailTabState() {
  const active = normalizeDetailTab(state.detailTab);
  document.body.dataset.detailTab = active;
  for (const button of els.contextDimensions.querySelectorAll('[data-context-view]')) {
    button.setAttribute('aria-pressed', String(active === 'context' && button.dataset.contextView === state.contextView));
  }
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
  const labels = { idle: '等待任务', running: '正在执行', exited: '执行结束', failed: '执行失败' };
  els.runTitle.textContent = `${state.activeRunId ? `运行 #${state.activeRunId} · ` : ''}${labels[status.state] || status.state || '等待任务'}`;
  els.runSubtitle.textContent = status.cwd || '发送一条消息，开始查看请求与执行过程。';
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
  switchConversationWorkspace({ cwd: currentWorkdir() || status?.cwd || '', force: false });
  setRunnerState(status);
  const failedTurn = status.state === 'failed' && conversationEvents().some(e => e.runId === state.activeRunId && e.type === 'session.failed') &&
    state.conversation.turns.find(turn => turn.run_id === state.activeRunId && !turn.failure);
  if (failedTurn) {
    failedTurn.failure = conversationFailure(conversationEvents(), failedTurn.run_id, status);
    renderConversationStatus();
  }
  renderTraceIdentity();
  if (status?.state === 'failed' && status?.error && !state.conversation.pendingTurn && !failedTurn) {
    setNote(compactDiagnostic(status.error).summary);
  }
}

function renderStats(stats) {
  state.stats = {
    ...ZERO_STATS,
    ...(stats || {})
  };
  if (state.traceScope !== 'all' && !document.querySelector('.trace-statistics').open) return;
  const data = state.traceScope === 'all' ? state.stats : retainedStats(traceEvents());
  els.statEvents.textContent = formatNumber(data.event_count);
  els.statRequests.textContent = formatNumber(data.generation_count ?? data.request_count);
  els.statResponses.textContent = formatNumber(data.completion_count ?? data.response_count);
  document.querySelector('#statPrewarm').textContent = formatNumber(data.prewarm_count || 0);
  document.querySelector('#statRetries').textContent = formatNumber(data.retry_count || 0);
  document.querySelector('#statReconnects').textContent = formatNumber(data.handshake_retry_count || 0);
  els.statTools.textContent = formatNumber(data.model_tool_count ?? data.tool_call_count);
  document.querySelector('#statExecutions').textContent = formatNumber(data.cli_execution_count || 0);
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
  if (!state.search && state.filter === 'all' && !shouldSurfaceEvent(event)) {
    return false;
  }
  return matchesTrace(event, state.search, state.filter);
}

function shouldSurfaceEvent(event) {
  const type = String(event?.type || '');
  if (type === 'model.response.delta') {
    return false;
  }

  if (type === 'network.ws.frame') {
    if (event.body_truncated || event.body_json_truncated || event.body_decode_error) return true;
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
    // Socket lifecycle events belong to a connection, not a model exchange.
    // Keep them selectable in Raw events without displacing the last request.
    if (['network.ws.open','network.ws.close','network.ws.flush','network.ws.retry'].includes(entries[index]?.type)) continue;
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
  const surfaced = traceEvents()
    .filter((event) => state.search || state.filter !== 'all' || shouldSurfaceEvent(event))
    .slice();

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
    return 'context';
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
    <div class="event-summary">${escapeHtml(truncateText(view.summary, 140))}</div>
  `;
  li.tabIndex = 0;
  li.setAttribute('role', 'button');
  li.setAttribute('aria-pressed', event.id === state.selectedEventId ? 'true' : 'false');
  const selectEvent = () => {
    els.followEvents.checked = false;
    state.selectedEventId = event.id;
    setAppTab('visualization');
    setViewerTab('request');
    setDetailTab(preferredDetailTabForEvent(event));
    renderEventList();
    renderEventDetail();
  };
  li.addEventListener('click', selectEvent);
  li.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectEvent(); }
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
  if (state.appTab !== 'visualization' || state.viewerTab !== 'timeline') return;
  els.eventList.onscroll = null;
  const events = traceEvents();
  const matches = events.filter((event) => matchesTrace(event, state.search, state.filter));
  els.traceCount.textContent = `${matches.length} 匹配 / ${events.length} 已保留`;
  els.exportTrace.disabled = !events.length;
  els.exportFilteredTrace.disabled = !matches.length;
  if (matches.length>180) {
    const visible = matches.filter(eventMatchesFilter);
    if (visible.length>180) return virtualEvents(els.eventList,visible,createEventListItem,state.selectedEventId,els.followEvents.checked);
  }
  els.eventList.innerHTML = '';
  const groups = buildTimelineGroups();
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      visibleEvents: group.events.filter(eventMatchesFilter)
    }))
    .filter((group) => group.visibleEvents.length > 0);

  if (!visibleGroups.length) {
    els.eventList.innerHTML = `<li class="empty-hint">${state.search || state.filter !== 'all' ? '没有匹配事件，试试其他关键词或重置筛选。' : '尚无事件。发送任务后，这里会显示请求与响应。'}</li>`;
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
    details.open = Boolean(state.search) || containsSelected || (typeof storedOpen === 'boolean' ? storedOpen : group.key === latestRoundKey);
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
  return runTraceEvents(traceEvents(), event);
}

function findRunRequestContext(event) {
  return requestContextFor(traceEvents(), event);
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

function flowResponse(round, event) {
  if (!round.response || round.response.errorEvent) {
    round.response = {
      eventId: event.id, tone: 'response', texts: [], meta: [], messageEvents: [],
      wireEvents: [], completedEvent: null, errorEvent: null
    };
  }
  return round.response;
}

function buildResponseFlow(event, runEvents = runEventsFor(event)) {
  if (!runEvents.length) {
    return [];
  }

  const sessionRequestEvent = runEvents.find((entry) => entry.type === 'session.request') || null;
  const rounds = [];
  const currentRoundRef = { current: null };
  const toolBlocks = new Map();

  for (const entry of runEvents) {
    if (entry.type === 'model.request') {
      const phase = isSetup(entry) ? 'setup' : entry.payload?.request_phase || (entry.payload?.previous_response_id ? 'continuation' : 'initial');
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

    if (entry.type === 'model.response.message' || (entry.category === 'response' && entry.item?.type === 'agent_message')) {
      const round = ensureFlowRound(rounds, currentRoundRef);
      const response = flowResponse(round, entry);
      if (entry.type === 'model.response.message') response.wireEvents.push(entry);
      const tag = entry.payload?.response_id ? 'response ' + entry.payload.response_id
        : entry.item?.status ? 'status ' + entry.item.status : '';
      if (tag && !response.meta.includes(tag)) response.meta.push(tag);
      response.messageEvents.push(entry);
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
      const response = flowResponse(round, entry);
      response.wireEvents.push(entry);
      const usageBits = [];
      if (entry.usage) {
        usageBits.push(`in ${formatNumber(entry.usage.input_tokens)}`);
        usageBits.push(`cached ${formatNumber(entry.usage.cached_input_tokens)}`);
        usageBits.push(`out ${formatNumber(entry.usage.output_tokens)}`);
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
        texts: [entry.summary || 'Model response error'],
        meta: ['error'],
        messageEvents: [],
        completedEvent: null,
        errorEvent: entry
      };
    }
  }

  for (const { response } of rounds) {
    if (!response?.wireEvents) continue;
    // Part completions, full messages and the final snapshot can describe the same output.
    response.texts = capturedAssistantMessages(response.wireEvents, event.runId);
    for (const entry of response.messageEvents) {
      if (entry.item?.type !== 'agent_message') continue;
      const text = extractReadableMessage(entry.item);
      if (text && !response.texts.some(value => value.trim() === text)) response.texts.push(text);
    }
  }
  return rounds.filter((round) => round.request || round.requests?.length || round.response || round.tools.length > 0);
}

// Protocol and response tabs use the same detail data, but render independently.
function registerFlowDetails(round, requestPasses, detailLookup) {
  requestPasses.forEach((requestPass, requestIndex) => {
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
  });
  round.tools.forEach((tool, index) => {
    const toolDetailKey = `round-${round.index}-tool-${index + 1}`;
    const toolResultKey = `${toolDetailKey}-result`;
    const toolStatus = computeToolStatus(tool);
    const timing = computeToolTiming(tool);
    detailLookup.set(toolDetailKey, {
      title: `tool call detail · round ${round.index} / tool ${index + 1}`,
      meta: tool.command || 'tool call',
      rootLabel: 'tool_call',
      get value() {
        return {
          kind: tool.kind || null,
          status: tool.status || null,
          command: tool.command || '',
          summary: summarizeToolCallText(tool) || prettyToolKind(tool.kind || tool.itemType || 'tool'),
          call_payload: toolCallPayload(tool),
          started_at: timing.startedAt,
          completed_at: timing.completedAt,
          duration_ms: timing.durationMs,
          call_event: tool.callEvent || null,
          started_event: tool.startedEvent,
          completed_event: tool.completedEvent
        };
      }
    });
    detailLookup.set(toolResultKey, {
      title: `tool response · round ${round.index} / tool ${index + 1}`,
      meta: tool.command || 'tool response',
      rootLabel: 'tool_response',
      get value() {
        return {
          kind: tool.kind || null,
          status: tool.status || null,
          command: tool.command || '',
          response_text: summarizeToolResponseText(tool, toolStatus),
          response_payload: toolResponsePayload(tool),
          response_sections: buildToolResponseSections(toolResponsePayload(tool), toolStatus),
          started_at: timing.startedAt,
          completed_at: timing.completedAt,
          duration_ms: timing.durationMs,
          result_event: tool.resultEvent || tool.completedEvent || null,
          completed_event: tool.completedEvent
        };
      }
    });
  });
  const responseTone = round.response?.tone || 'response';
  if (round.response || round.tools.length) {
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
      registerFlowDetails(round, requestPasses, detailLookup);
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

function renderProtocolFlow(event, detailLookup) {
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
      registerFlowDetails(round, requestPasses, detailLookup);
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

async function writeClipboardText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch { /* Older or restricted browsers may still support user-initiated copy. */ }
  const focused = document.activeElement;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', 'true');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  (focused?.closest('dialog[open]') || document.body).appendChild(area);
  try {
    area.select();
    if (!document.execCommand('copy')) throw new Error('浏览器未允许访问剪贴板，请选择文本后手动复制。');
  } finally {
    area.remove();
    focused?.focus({ preventScroll: true });
  }
}

async function copyJsonModalSource() {
  if (!state.modal) {
    return;
  }

  const text = formatJsonSource(state.modal.value);
  try {
    await writeClipboardText(text);
    els.jsonModalCopyJson.textContent = '已复制 JSON';
    setNote(`Copied JSON source: ${jsonModalFileName()}`);
  } catch (error) {
    els.jsonModalCopyJson.textContent = '复制失败';
    setNote(`Failed to copy JSON source: ${String(error?.message || error)}`, true);
  }
}

function downloadJsonModalSource() {
  if (!state.modal) {
    return;
  }

  downloadJsonValue(state.modal.value, jsonModalFileName());
}

function downloadJsonValue(value, filename) {
  const blob = new Blob([formatJsonSource(value)], {
    type: 'application/json;charset=utf-8'
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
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
  els.jsonModalCopyJson.textContent = '复制 JSON';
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
  if (state.appTab !== 'visualization' || state.viewerTab !== 'request') return;
  const events = traceEvents();
  if (!events.some(event => event.id === state.selectedEventId)) state.selectedEventId = latestSurfacedEvent(events)?.id || null;
  const tab = normalizeDetailTab(state.detailTab);
  if (tab === 'context') return renderContextInspector();
  let picked = events.find((event) => event.id === state.selectedEventId) || null;
  if (!picked && events.length > 0) {
    picked = preferredInspectorFallbackEvent(events);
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

  if (picked.deferred_body) {
    loadRawEvent(picked).then(full=>{
      if (state.selectedEventId!==full.id) return;
      const index = state.events.indexOf(picked);
      if (index < 0) return;
      state.events[index]=full;
      state.traceCache=null;
      renderEventDetail();
    }).catch(error=>setNote(error.message,true));
  }
  state.flowDetailLookup = new Map();
  if (tab === 'request') return renderRequestOverview(picked, state.flowDetailLookup);
  if (tab === 'response') return renderResponseFlow(picked, state.flowDetailLookup);
  if (tab === 'protocol') return renderProtocolFlow(picked, state.flowDetailLookup);
  if (tab === 'overview') {
    const view = describeEventView(picked);
    els.eventHero.innerHTML = `
      <div class="hero-kicker">${escapeHtml(view.badge || 'system')} · ${escapeHtml(view.kicker || 'event')}</div>
      <div class="hero-title">${escapeHtml(view.title)}</div>
      <div class="hero-sub">${escapeHtml(view.path ? `${view.path}\n${view.summary}` : view.summary)}</div>
    `;
    renderInspectorHighlights(buildInspectorHighlights(picked, view));
    renderInspectorFacts(buildInspectorFacts(picked));
    return renderInspectorMessages(buildInspectorMessages(picked));
  }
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

function renderContextInspector() {
  const events = traceEvents();
  const follow = els.followEvents.checked;
  const scoped = conversationEvents();
  const currentTurn = state.conversation.pendingTurn || state.conversation.turns.at(-1);
  const focusId = contextSelectionId(events, state.selectedEventId, follow,
    state.traceScope === 'conversation' ? currentTurn?.run_id : undefined);
  const current = events.findLast(event => event.id === focusId);
  const local = current && scoped.includes(current) ? evidenceFor(scoped, current.runId, true) : null;
  if (local && (local.ended || (!follow && state.contextNode === 'harness'))) {
    const key = [current.runId, local.reason, local.loading, local.trace?.items.length, local.run.length, t('trace.context')].join(':');
    if (state.contextRendered?.localKey !== key || state.contextRendered?.start !== local.start) {
      state.contextInspection = null;
      state.contextRendered = { localKey: key, start: local.start };
      state.contextNodes = [];
      state.contextJsonTree = null;
      els.contextInspector.innerHTML = renderRunEvidence(local, renderMarkdownHtml);
      refreshUi(els.contextInspector);
    }
    return;
  }
  const handoff = follow && (events === scoped || scoped.includes(current))
    ? previousTurnContext(scoped, state.conversation) : null;
  const selection = handoff?.id ?? focusId;
  let context = inspectRequestContext(events, selection, { scope: state.contextScope });
  const preview = !context && sameRunPreview(events, selection);
  if (preview) context = inspectRequestContext(events, preview.id, { scope: state.contextScope });
  state.contextInspection = context;
  if (!context) {
    state.contextRendered = null;
    state.contextJsonTree = null;
    const selected = events.find(event => event.id === selection);
    if (!events.length && state.traceScope === 'conversation') {
      els.contextInspector.innerHTML = `<div class="context-empty">
        <svg class="trace-empty-icon" aria-hidden="true" viewBox="0 0 120 64" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 32h33l8-12 11 26 10-36 9 29 5-7h38"/><circle cx="19" cy="32" r="3"/><circle cx="101" cy="32" r="3"/>
        </svg>
        <h3>${escapeHtml(t('trace.conversationEmpty'))}</h3><p>${escapeHtml(t('trace.conversationEmptyHint'))}</p>
        <div><button type="button" data-trace-target="input">${escapeHtml(t('nav.workspace'))}</button>
        ${state.events.length ? `<button type="button" data-trace-target="all">${escapeHtml(t('trace.allCaptures'))}</button>` : ''}</div>
      </div>`;
      return;
    }
    const available = events.findLast(event => event.type === 'model.request' && event.payload?.request_body);
    const reason = missingCaptureReason(events, selected);
    const showAll = state.traceScope === 'conversation' && state.events.some(event => event.type === 'model.request');
    els.contextInspector.innerHTML = `<div class="context-empty">
      <h3>${escapeHtml(t('trace.' + reason))}</h3>
      <p>${escapeHtml(t('trace.' + reason + 'Hint'))}</p>
      ${selected?.body_decode_error ? `<code>${escapeHtml(selected.body_decode_error)}</code>` : ''}
      <div>${available ? `<button type="button" data-context-request="${escapeHtml(available.id)}">${escapeHtml(t('trace.openCaptured'))}</button>`
        : showAll ? `<button type="button" data-trace-target="all">${escapeHtml(t('trace.allCaptures'))}</button>` : ''}
      <button type="button" data-trace-target="timeline">${escapeHtml(t('trace.events'))}</button></div>
    </div>`;
    return;
  }
  const renderKey = JSON.stringify([context.event.id, context.requests.length, context.sourceAvailable, context.truncated, context.referencedResponse?.id, state.contextNode, state.contextView, state.contextQuery, state.contextScope, context.chain.current.output.length, context.chain.current.response?.id, context.chain.calls.map((call) => call.results.length), context.chain.issues, context.harness.boundaries.map((event) => event.id), context.harness.executions.map(({ event }) => event.id), context.harness.relatedRuns]);
  const notice = handoff ? t(handoff.waiting ? 'trace.awaitingRequest' : 'trace.noGeneration', { count: handoff.turn })
    : preview ? t('trace.sameRunPreview', { id: preview.runId }) : '';
  if (state.contextRendered?.key === renderKey && state.contextRendered.body === context.body && state.contextRendered.reply === context.reply) {
    const status = els.contextInspector.querySelector('.cx-handoff');
    if (status.textContent !== notice) status.textContent = notice;
    return;
  }
  const directoryOpen = els.contextInspector.querySelector('.cx-directory')?.open ?? !window.matchMedia('(max-width: 760px)').matches;
  const result = renderContextWorkbench(context, { selectedNode: state.contextNode, group: state.contextView, query: state.contextQuery, directoryOpen, renderMarkdown: renderMarkdownHtml });
  const old = els.contextInspector;
  const sameRequest = state.contextRendered?.eventId === context.event.id && state.contextRendered?.scope === context.scope;
  const sameDirectory = sameRequest && state.contextRendered?.query === state.contextQuery && state.contextRendered?.group === state.contextView;
  const openGroups = sameDirectory ? new Map([...old.querySelectorAll('[data-context-directory]')].map(element => [element.dataset.contextDirectory, element.open])) : null;
  const disclosures = sameRequest ? ['.cx-identity', '.cx-reference', '.cx-method', '.cx-reply', '.cx-json-description'].map(selector => [selector, old.querySelector(selector)?.open]) : [];
  const focused = old.contains(document.activeElement) ? document.activeElement : null;
  const searchSelection = focused?.id === 'contextNodeSearch' ? [focused.selectionStart, focused.selectionEnd, focused.selectionDirection] : null;
  const focusedPath = sameRequest && focused?.matches('.jt-summary') ? focused.parentElement.dataset.jsonPath : null;
  const jsonKey = JSON.stringify([context.event.id, context.scope]);
  if (state.contextJsonState?.key !== jsonKey) {
    state.contextJsonState = { key: jsonKey, mode: 'tree', openPaths: new Set(['[]', '["context"]']) };
  } else if (state.contextJsonTree) {
    state.contextJsonState.openPaths = state.contextJsonTree.snapshot();
  }
  const callsOpen = old.querySelector('.cx-calls')?.open ?? true;
  const scrollSelectors = ['.cx-navigation', '.cx-call-list', '.cx-directory > nav'];
  if (sameRequest) scrollSelectors.push('.cx-reader', '.cx-json-tree', '.cx-full-json', '.cx-reply .conversation-bubble-text');
  const scroll = Object.fromEntries(scrollSelectors.map((selector) => {
    const element = old.querySelector(selector);
    return [selector, [element?.scrollLeft || 0, element?.scrollTop || 0]];
  }));
  state.contextNodes = result.nodes;
  state.contextNode = result.selected.id;
  state.contextRendered = { key: renderKey, body: context.body, reply: context.reply, eventId: context.event.id, scope: context.scope, query: state.contextQuery, group: state.contextView };
  old.innerHTML = result.html;
  old.querySelector('.cx-handoff').textContent = notice;
  state.contextJsonTree = null;
  const tree = old.querySelector('.cx-json-tree');
  if (tree) {
    state.contextJsonTree = mountJsonTree(tree, buildContextExport(context), { openPaths: state.contextJsonState.openPaths });
    setContextJsonMode(state.contextJsonState.mode);
  }
  old.querySelector('.cx-calls').open = callsOpen;
  for (const [selector, open] of disclosures) if (open != null && old.querySelector(selector)) old.querySelector(selector).open = open;
  if (openGroups) for (const element of old.querySelectorAll('[data-context-directory]')) element.open = openGroups.get(element.dataset.contextDirectory) ?? element.open;
  refreshUi(old);
  for (const [selector, position] of Object.entries(scroll)) old.querySelector(selector)?.scrollTo(...position);
  if (searchSelection) {
    const input = old.querySelector('#contextNodeSearch');
    input?.focus({ preventScroll: true });
    if (searchSelection[0] != null) input?.setSelectionRange(...searchSelection);
  } else if (focusedPath) {
    old.querySelector(`[data-json-path="${CSS.escape(focusedPath)}"] > summary`)?.focus({ preventScroll: true });
  }
  if (!sameRequest && state.appTab === 'visualization') revealSelectedContextRequest();
}

function setContextJsonMode(mode) {
  state.contextJsonState.mode = mode;
  const source = mode === 'source';
  els.contextInspector.querySelector('.cx-json-tree').hidden = source;
  els.contextInspector.querySelector('.cx-full-json').hidden = !source;
  els.contextInspector.querySelector('.cx-json-tree-actions').hidden = source;
  for (const button of els.contextInspector.querySelectorAll('[data-json-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.jsonMode === mode));
  }
}

function setEvents(events) {
  state.events = Array.isArray(events) ? events.slice() : [];
  if (state.conversation.turns.some(turn => !turn.assistant && !turn.interrupted)) renderConversationThread();
  const scopedEvents = traceEvents();
  renderStats(state.stats);
  renderContextWindow();
  // A restored conversation renders before the initial capture snapshot arrives.
  // Populate its tool panels once evidence is available, without moving scroll.
  for (const runId of new Set([...els.conversationThread.querySelectorAll('[data-tool-activity-run]')]
    .map(node => Number(node.dataset.toolActivityRun)))) updateToolActivity(runId);
  renderRunError();
  state.timelineGroupsOpen = {};
  let selected = null;
  if ((!state.selectedEventId || els.followEvents.checked) && scopedEvents.length > 0) {
    selected = latestSurfacedEvent(scopedEvents) || null;
    state.selectedEventId = selected?.id || null;
  } else if (state.selectedEventId) {
    selected = scopedEvents.find((event) => event.id === state.selectedEventId) || null;
    if (!selected || !shouldSurfaceEvent(selected)) {
      selected = latestSurfacedEvent(scopedEvents) || null;
      state.selectedEventId = selected?.id || null;
    }
  }
  if (selected) {
    setDetailTab('context');
  }
  renderEventList();
  renderEventDetail();
}

const rawLoads = new WeakMap();
async function loadRawEvent(event) {
  if (!event.deferred_body) return event;
  if (rawLoads.has(event)) return rawLoads.get(event);
  const request = fetchJson('/api/events/'+encodeURIComponent(event.id)).then(full=>{
    if (full.id !== event.id || full.timestamp !== event.timestamp) throw new Error('Capture changed; refresh before exporting.');
    return full;
  }).finally(()=>rawLoads.delete(event));
  rawLoads.set(event,request);
  return request;
}

const liveBatch = createFrameBatch(messages=>{
  const removed=new Set(), tools=new Set();
  let updateWindow=false, reply=false, visible=false;
  const pending=state.conversation.pendingTurn;
  for (const {event,evicted_event_ids:ids} of messages) {
    if (!event) continue;
    if (Array.isArray(ids)) {
      state.events.push(event);
      for (const id of ids) removed.add(id);
    } else retainCaptureEvent(state.events,event,state.capture.max_events);
    const type=event.type;
    visible ||= shouldSurfaceEvent(event);
    updateWindow ||= ['native.context','model.response.completed','model.request'].includes(type);
    if (type==='session.request' && pending?.submission_id && pending.submission_id===event.payload?.submission_id) pending.run_id=event.runId;
    if (pending?.run_id===event.runId && pending) {
      if (type === 'session.interrupted' || (type === 'session.stopped' && event.payload?.stopped)) pending.interrupted = true;
      reply ||= ['model.response.delta', 'model.response.message', 'model.response.completed'].includes(type);
    }
    if (['item.started','item.updated','item.completed'].includes(type)) tools.add(event.runId);
  }
  if (removed.size) state.events=state.events.filter(e=>!removed.has(e.id));
  const last=messages.at(-1);
  renderStats(last.stats || state.stats);
  if (last.capture) renderCaptureStatus(last.capture);
  if (reply) updatePendingReply();
  for (const run of tools) updateToolActivity(run);
  if (updateWindow) renderContextWindow();
  if (visible) {
    if (!state.selectedEventId || els.followEvents.checked) state.selectedEventId=latestSurfacedEvent(traceEvents())?.id || null;
    renderRunError();
  }
  if (state.appTab!=='visualization' || state.viewerTab==='terminal') return;
  if (!visible && !state.search && state.filter==='all') return;
  if (state.viewerTab==='timeline') {
    const list=els.eventList;
    const follow=els.followEvents.checked && list.scrollTop+list.clientHeight>=list.scrollHeight-60;
    renderEventList();
    if (follow) list.scrollTop=list.scrollHeight;
  }
  renderEventDetail();
});

function send(payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  if (payload.type === 'start' && (state.startPending || state.runnerState === 'running')) {
    setNote('任务正在运行，请等待完成或点击停止。', true);
    return false;
  }
  if (['start','stop','input'].includes(payload.type) && !state.snapshotReady) return false;
  if (['input', 'resize'].includes(payload.type)) {
    if (state.startPending) payload.submission_id = state.submissionId;
    else payload.runId = state.activeRunId;
  }
  if (payload.type==='start') {
    state.submissionId = newConversationId();
    payload.submission_id = state.submissionId;
  }
  state.ws.send(JSON.stringify(payload));
  if (payload.type === 'start') {
    state.startPending = true;
    renderRunControls();
  }
  return true;
}

function fitAndResize() {
  if (!state.fitAddon || !state.terminal) {
    return;
  }
  state.fitAddon.fit();
  send({ type: 'resize', cols: state.terminal.cols, rows: state.terminal.rows });
}

function acceptNativeSession(session) {
  if (session) serverNativeSession = session;
  const id = nativeThreadId({ native_thread_id: session?.thread_id });
  if (!id || currentWorkspaceStorageKey(session.cwd) !== currentWorkspaceStorageKey()) return;
  const pending = state.conversation.pendingTurn;
  if (!pending || (pending.run_id && pending.run_id !== session.run_id)) return;
  if (pending.submission_id && session.submission_id && pending.submission_id!==session.submission_id) return;
  if (!pending.run_id && session.submission_id && session.submission_id===pending.submission_id) pending.run_id=session.run_id;
  if (nativeThreadId(state.conversation) && nativeThreadId(state.conversation) !== id) return;
  state.conversation.native_thread_id = id;
  renderConversationStatus();
  refreshNativeContext();
}

function renderCaptureStatus(capture) {
  state.capture = { ...state.capture, ...capture };
  const notices = [];
  const { dropped_events: count, dropped_context_events: keyCount, persistence, truncated_payloads, decode_errors } = state.capture;
  if (count) {
    const critical = keyCount ? t('capture.critical', { count: keyCount }) : '';
    notices.push(t(keyCount === 0 ? 'capture.omitted' : 'capture.evicted', { count, critical }));
  }
  if (persistence?.error) notices.push(t('capture.persistError', { error: persistence.error }));
  if (truncated_payloads) notices.push(t('capture.truncated', { count: truncated_payloads }));
  if (decode_errors) notices.push(t('capture.decodeError', { count: decode_errors }));
  els.captureNotice.hidden = notices.length === 0;
  els.captureNotice.textContent = notices.join(' ');
}

function renderViewerVersion(version) {
  const label = document.querySelector('#viewerVersion');
  label.textContent = version ? 'v' + version : '';
  label.hidden = !version;
}

const approvalDialog = document.querySelector('#turnApproval');
let activeApproval;
function showApproval(prompt) {
  activeApproval = prompt;
  if (!prompt) {
    approvalDialog.close();
    return;
  }
  const title = approvalDialog.querySelector('h2');
  title.dataset.i18n = prompt.method.includes('fileChange') ? 'approval.file' : 'approval.command';
  title.textContent = t(title.dataset.i18n);
  approvalDialog.querySelector('p').textContent = [prompt.cwd, prompt.reason].filter(Boolean).join('\n');
  approvalDialog.querySelector('pre').textContent = prompt.details;
  if (!approvalDialog.open) approvalDialog.showModal();
}
function decideApproval(decision) {
  if (!activeApproval) return;
  const { token, runId } = activeApproval;
  send({ type: 'app.approval', token, runId, decision });
  showApproval(null);
}
approvalDialog.addEventListener('cancel', () => decideApproval('decline'));
approvalDialog.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  decideApproval(event.submitter?.value || 'decline');
});

function handleMessage(raw) {
  let message = null;
  try {
    message = JSON.parse(String(raw.data || '{}'));
  } catch {
    return;
  }

  if (message.type === 'app.approval') { showApproval(message.approval); return; }
  if (message.type === 'app.delta') {
    const pending = state.conversation.pendingTurn;
    if (pending && pending.run_id === message.runId) {
      if (pending.appItem !== message.itemId) pending.appText = '';
      pending.appItem = message.itemId;
      pending.appText = (pending.appText || '') + message.delta;
      updatePendingReply();
    }
    return;
  }
  if (message.type==='codex.event') { liveBatch.enqueue(message); return; }
  if (message.type==='snapshot.chunk') { snapshotChunks.push(...message.events); return; }
  if (message.type==='snapshot') {
    liveBatch.reset();
    message.events=snapshotChunks.concat(message.events || []);
    snapshotChunks=[];
  } else if (['status','stopped','started','error','native.session'].includes(message.type)) liveBatch.flush();
  if (message.capture) renderCaptureStatus(message.capture);
  if (message.type === 'native.session') {
    acceptNativeSession(message.native_session);
    return;
  }

  if (message.type === 'snapshot') {
    if (reconnectAttempts) composerFeedback.clear();
    renderViewerVersion(message.version);
    showApproval(message.approval);
    state.snapshotReady=true;
    // The snapshot can beat /api/status. Load its workspace before matching
    // the saved submission, not after we already checked an empty conversation.
    state.activeRunId = Number(message.runId || 0);
    renderStatus(message.status || {});
    const pending=state.conversation.pendingTurn;
    const recovered=pendingSnapshot(pending,message);
    if (recovered?.unconfirmed) {
      state.conversation.pendingTurn=null;
      renderConversationStatus();
      setNote(t('run.unconfirmed'), true);
    } else if (recovered) {
      pending.run_id=recovered.runId;
      if (message.partialReply && message.partialReply.runId === pending.run_id) {
        pending.appItem = message.partialReply.itemId;
        pending.appText = message.partialReply.text;
      }
      if (!pending.accepted && recovered.runId != null && recovered.status.state !== 'failed') acceptSubmittedDraft();
    }
    reconnectAttempts=0;
    acceptNativeSession(message.native_session);
    renderStats(message.stats || {});
    renderProxy(message.proxy || {});
    renderSystemDefaults(message.defaults || null);
    setEvents(message.events || []);
    if (recovered?.status && recovered.status.state !== 'running') {
      finalizePendingConversationTurn(recovered.status, { force: true });
    } else if (recovered?.status) {
      renderConversationStatus();
      updatePendingReply();
    }
    fitAndResize();
    return;
  }

  if (message.type === 'started') {
    state.activeRunId = Number(message.runId || 0) || state.activeRunId;
    renderStatus(message.status || {});
    acceptNativeSession(message.native_session);
    renderStats(message.stats || {});
    renderProxy(message.proxy || {});
    renderSystemDefaults(message.defaults || null);
    if (message.events) setEvents(message.events);
    renderRunError();
    if (state.conversation.pendingTurn && !state.conversation.pendingTurn.run_id) {
      state.conversation.pendingTurn.run_id = state.activeRunId;
      renderConversationStatus();
    }
    if (message.status?.state === 'running') {
      acceptSubmittedDraft();
      renderConversationStatus();
      setNote(`Run #${message.runId} started`);
    } else if (message.status?.error) {
      setNote(String(message.status.error), true);
    } else {
      setNote(`Run #${message.runId} failed to start`, true);
    }
    return;
  }

  if (message.type === 'status') {
    if (message.runId && message.runId<state.activeRunId) return;
    if (message.runId) state.activeRunId=message.runId;
    const wasStopping = state.stopPending;
    renderStatus(message.status || {});
    if (message.status?.state !== 'running' && (!message.runId || state.conversation.pendingTurn?.run_id===message.runId)) {
      finalizePendingConversationTurn(message.status || {}, { force: true });
      if (wasStopping && message.status?.outcome === 'stopped') setNote('已停止生成，可以继续发送消息。');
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

  if (message.type === 'output') {
    const text = message.output?.data;
    if (typeof text === 'string' && text.length > 0) {
      state.terminal.write(text);
    }
    return;
  }

  if (message.type === 'error') {
    if (message.action) {
      if (message.action === 'stop') state.stopPending = false;
      renderRunControls();
      if (message.action !== 'resize') setNote(String(message.message), true);
      return;
    }
    state.startPending = false;
    state.stopPending = false;
    renderRunControls();
    const info = String(message.message || 'unknown error');
    if (state.conversation.pendingTurn && !state.conversation.pendingTurn.accepted) {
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
    if (message.status?.state !== 'running') {
      finalizePendingConversationTurn(message.status || {}, { force: true });
      setNote(message.stopped ? '已停止生成，可以继续发送消息。' : '当前没有运行中的任务。');
    }
  }
}

let snapshotChunks=[];
let reconnectAttempts=0;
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
  snapshotChunks=[];
  state.snapshotReady=false;
  renderRunControls();
  const ws = new WebSocket(`${protocol}://${window.location.host}/ws/terminal?delivery=compact`);
  const handshake=setTimeout(()=>{if (ws.readyState===WebSocket.CONNECTING) ws.close();},15000);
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
    clearTimeout(handshake);
    setSocketState(true);
    setNote('WebSocket connected');
    startWsHeartbeat();
  });
  ws.addEventListener('message',event=>{
    if (seq!==state.wsSeq || ws!==state.ws) return;
    handleMessage(event);
  });
  ws.addEventListener('close', async (event) => {
    if (seq !== state.wsSeq || ws !== state.ws) {
      return;
    }
    clearTimeout(handshake);
    state.ws = null;
    state.snapshotReady=false;
    clearWsHeartbeat();
    setSocketState(false);
    if (state.manualClose) {
      return;
    }
    const detail = 'WebSocket disconnected, retrying...';
    const suffix = event?.code ? ` [code ${event.code}]` : '';
    setNote(`${detail}${suffix}`, true);
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
    }
    state.reconnectTimer = setTimeout(connectSocket, Math.min(15000,600*2**reconnectAttempts++));
  });
  ws.addEventListener('error', () => {
    if (seq !== state.wsSeq || ws !== state.ws) {
      return;
    }
    setSocketState(false);
  });
}

function startCommand() {
  if (rejectBusySubmission()) return;
  switchConversationWorkspace({ cwd: currentWorkdir(), force: false });
  const command = String(els.command.value || '').trim();
  if (!command) {
    setNote('Command 不能为空', true);
    return;
  }

  const attachmentError = attachmentSubmissionError(state.attachments);
  if (attachmentError) {
    setNote(attachmentError, true);
    return;
  }

  if (looksLikePromptInput(command)) {
    if (needsNativeSession(state.conversation)) {
      offerNativeConversation(startCommand);
      return;
    }
    const model = String(els.model.value || '').trim() || undefined;
    const attachments = attachmentPayload();
    const payload = nativeTaskPayload({
      task: command,
      model,
      cwd: String(els.workdir.value || '').trim() || undefined,
      attachments,
      conversation: state.conversation
    });
    if (!send(payload)) {
      setNote('WebSocket not connected', true);
      return;
    }
    state.conversation.pendingTurn = {
      submission_id: payload.submission_id,
      run_id: null,
      user: command,
      composer: 'command',
      model: model || String(state.systemDefaults?.model || ''),
      attachments,
      started_at: new Date().toISOString()
    };
    renderConversationStatus();
    setNote(t('session.running'));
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
  if (rejectBusySubmission()) return;
  switchConversationWorkspace({ cwd: currentWorkdir(), force: false });
  const task = String(els.task.value || '').trim();
  if (!task && !state.attachments.length) {
    setNote(t('composer.empty'), true);
    return;
  }

  if (handleComposerSlashCommand(task)) {
    return;
  }

  const attachmentError = attachmentSubmissionError(state.attachments);
  if (attachmentError) {
    setNote(attachmentError, true);
    return;
  }

  const model = String(els.model.value || '').trim() || undefined;
  const attachments = attachmentPayload();
  if (needsNativeSession(state.conversation)) {
    offerNativeConversation(runTask);
    return;
  }
  const payload = nativeTaskPayload({
    task,
    model,
    cwd: String(els.workdir.value || '').trim() || undefined,
    attachments,
    conversation: state.conversation
  });

  composerFeedback.clear();
  if (!send(payload)) {
    setNote('WebSocket not connected', true);
    return;
  }

  state.conversation.pendingTurn = {
    submission_id: payload.submission_id,
    run_id: null,
    user: task,
    model: model || String(state.systemDefaults?.model || ''),
    attachments,
    composer: 'task',
    draft: els.task.value,
    started_at: new Date().toISOString()
  };
  renderConversationStatus();
  setNote(t('session.running'));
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
  renderRunError();
}

function renderRunError() {
  const event = latestFailure(state.appTab === 'input' ? conversationEvents() : traceEvents());
  const recorded = event && state.conversation.turns.some(turn=>turn.run_id === event.runId && turn.failure);
  els.runAlert.hidden = !event || (recorded && state.appTab==='input');
  if (!event) return;
  let error = event.payload?.error || event.payload || event;
  if (typeof error.message === 'string') {
    try { error = JSON.parse(error.message); } catch { /* Plain error text. */ }
  }
  const detail = error?.error ?? error;
  const message = typeof detail === 'string' ? detail : detail?.message;
  els.runAlertMessage.textContent = compactDiagnostic(message || event.summary || event.message || '请求失败').detail;
  if (els.runAlert.dataset.event!==event.id) {
    els.runAlert.dataset.event=event.id;
    els.runAlert.querySelector('details').open=false;
  }
  const modelError = detail?.code === 'model_not_found';
  els.runAlertHint.textContent = modelError
    ? '当前上游拒绝了所选模型。若本地可用，请核对会话诊断中的 codexBin、登录方式与代理上游；不同运行环境的模型列表不一定互通。'
    : '可在请求追踪中选择错误事件，检查原始响应与终端输出。';
  els.fixRunModel.hidden = !modelError;
}

function bindComposer() {
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-copy-error]');
    if (!button) return;
    try {
      await writeClipboardText(button.closest('details').querySelector('pre').textContent);
      button.textContent=t('run.copied');
    } catch { button.textContent=t('run.copyFailed'); }
    setTimeout(()=>button.textContent=t('run.copy'),1800);
  });
  document.querySelector('.composer-starters').addEventListener('click', event => {
    const starter = event.target.closest('[data-starter]');
    if (!starter || els.task.value || historyIsBusy()) return;
    els.task.value = t('welcome.' + starter.dataset.starter + 'Prompt');
    els.task.focus();
    els.task.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const modifierLabel = navigator.platform.toLowerCase().includes('mac') ? 'Cmd' : 'Ctrl';
  els.composerHint.textContent = `${modifierLabel} + Enter 发送`;
  setInputTheme(readInputTheme());
  setThreadsCollapsed(readThreadsCollapsed());
  setModelPickerOpen(false);
  els.model.value = '';
  refreshLocalModels();
  els.customModelForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const model = els.customModel.value.trim();
    if (!model) return;
    applyModelSelection(model);
    setModelPickerOpen(false);
    els.modelPickerTrigger.focus();
    setNote(`Model set to ${model}`);
  });

  els.inputThemeToggle?.addEventListener('click', () => {
    const modes = ['system', 'light', 'dark'];
    setInputTheme(modes[(modes.indexOf(state.themePreference) + 1) % modes.length]);
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.themePreference === 'system') setInputTheme('system');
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
    applyModelSelection(value);
    setModelPickerOpen(false);
    els.modelPickerTrigger.focus({ preventScroll: true });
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
      els.modelPickerTrigger.focus({ preventScroll: true });
    }
  });

  els.model.addEventListener('input', () => {
    state.modelTouched = els.model.value.trim().length > 0;
    renderModelPickerState();
  });

  els.threadsToggle?.addEventListener('click', () => {
    setThreadsCollapsed(!state.threadsCollapsed);
    renderThreadList();
  });
  els.threadList.addEventListener('click', (event) => {
    const rename = event.target.closest('[data-rename-turn]');
    if (rename) {
      openConversationRename(rename.dataset.renameTurn);
      return;
    }
    const button = event.target.closest('[data-session-turn]');
    if (button) navigateConversationTurn(button.dataset.sessionTurn);
  });
  els.historyList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-history-session]');
    if (button) openHistoryConversation(button.dataset.historySession);
  });
  els.renameSession.addEventListener('click', () => openConversationRename());
  els.renameForm.addEventListener('submit', saveConversationName);
  els.renameCancel.addEventListener('click', () => els.renameDialog.close());
  els.renameDialog.addEventListener('close', () => { state.renameTarget = null; });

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
      renderEventDetail();
      button.closest('details')?.removeAttribute('open');
    });
  }
  renderDetailTabState();
}

function bindAppTabs() {
  const menus = [...document.querySelectorAll('.workspace-more, .proxy-connect, .inspector-navigation, .trace-statistics, .project-settings')];
  document.addEventListener('pointerdown', (event) => {
    if (event.target.closest('dialog')) return;
    for (const menu of menus) if (!menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.target.closest('dialog')) return;
    if (event.key !== 'Escape') return;
    for (const menu of menus) {
      if (menu.open && menu.contains(document.activeElement)) menu.querySelector('summary').focus();
      menu.open = false;
    }
  });
  for (const menu of menus) menu.addEventListener('click', (event) => {
    if (!menu.matches('.project-settings, .proxy-connect') && event.target.closest('button')) menu.open = false;
  });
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

  for (const button of document.querySelectorAll('[data-sidebar-view]')) {
    button.addEventListener('click', () => {
      setAppTab('visualization');
      setViewerTab(button.dataset.sidebarView);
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
  try { els.workdir.value = localStorage.getItem(WORKDIR_STORAGE_KEY) || ''; } catch { /* Storage is optional. */ }
  // Hydrate before any render persists the initial conversation into this workspace.
  if (currentWorkdir()) {
    state.conversationWorkspaceKey = currentWorkspaceStorageKey();
    state.conversation = loadConversationForWorkspace(state.conversationWorkspaceKey);
  }
  const compactLayout = window.matchMedia('(max-width: 760px)');
  const workspaceDirectory = document.querySelector('.workspace-directory');
  workspaceDirectory.open = !compactLayout.matches;
  compactLayout.addEventListener('change', (event) => {
    workspaceDirectory.open = !event.matches;
    const directory = els.contextInspector.querySelector('.cx-directory');
    if (directory) directory.open = !event.matches;
  });
  window.addEventListener('resize', revealSelectedContextRequest);
  setupTerminal();
  bindProjectPicker();
  els.copyProxyCommand.addEventListener('click', async () => {
    const status = document.querySelector('#proxyCopyStatus');
    try {
      await writeClipboardText(els.proxyConnectCommand.textContent);
      status.textContent = t('proxy.copied');
    } catch { status.textContent = t('proxy.copyError'); }
  });
  els.proxyConnect.addEventListener('toggle', () => {
    document.querySelector('#proxyCopyStatus').textContent = '';
  });
  bindFilters();
  bindComposer();
  bindResponseFlow();
  bindAppTabs();
  bindDetailTabs();
  bindJsonModal();
  els.contextDimensions.addEventListener('click', (event) => {
    const button = event.target.closest('[data-context-view]');
    if (!button) return;
    state.contextView = button.dataset.contextView;
    setDetailTab('context');
    renderContextInspector();
    els.contextInspector.closest('.detail-scroll').scrollTop = 0;
  });
  els.contextInspector.addEventListener('change', (event) => {
    if (event.target.id !== 'contextRequestPicker') return;
    state.selectedEventId = event.target.value;
    els.followEvents.checked = false;
    renderEventList();
    renderEventDetail();
  });
  els.contextInspector.addEventListener('input', (event) => {
    if (event.target.id !== 'contextNodeSearch') return;
    const position = event.target.selectionStart;
    state.contextQuery = event.target.value;
    renderContextInspector();
    const input = els.contextInspector.querySelector('#contextNodeSearch');
    input?.focus();
    if (input && position != null) input.setSelectionRange(position, position);
  });
  els.contextInspector.addEventListener('click', async (event) => {
    if (event.target.closest('[data-jump-reply]')) {
      const reply = els.contextInspector.querySelector('.cx-reply');
      if (!reply) return;
      reply.open = true;
      reply.querySelector('summary').focus({ preventScroll: true });
      reply.scrollIntoView({ block: 'nearest' });
      return;
    }
    const target = event.target.closest('[data-trace-target]')?.dataset.traceTarget;
    if (target === 'timeline') {
      setViewerTab('timeline');
      return;
    }
    if (target === 'input') {
      setAppTab('input');
      els.task.focus();
      return;
    }
    if (target === 'all') {
      const scope = document.querySelector('#traceSessionScope');
      scope.value = 'all';
      scope.dispatchEvent(new Event('change', { bubbles: true }));
      scope.focus();
      return;
    }
    const latest = event.target.closest('[data-context-latest]');
    if (latest) {
      state.selectedEventId = latest.dataset.contextLatest;
      state.contextScope = 'linked';
      if (state.contextNode !== 'json') state.contextNode = 'overview';
      state.contextQuery = '';
      els.followEvents.checked = true;
      renderEventList();
      renderEventDetail();
      revealSelectedContextRequest();
      return;
    }
    if (event.target.closest('[data-context-audit]') && state.contextInspection) {
      downloadJsonValue(buildContextAudit(state.contextInspection), `codex-audit-${state.contextInspection.event.id}.json`);
      return;
    }
    const jsonMode = event.target.closest('[data-json-mode]');
    if (jsonMode) {
      setContextJsonMode(jsonMode.dataset.jsonMode);
      return;
    }
    const treeAction = event.target.closest('[data-json-tree-action]');
    if (treeAction && state.contextJsonTree) {
      const action = treeAction.dataset.jsonTreeAction;
      if (action === 'collapse') state.contextJsonTree.collapseAll();
      else if (action === 'level') state.contextJsonTree.expandLevel();
      else if (action === 'expand') {
        treeAction.disabled = true;
        treeAction.textContent = t('json.expanding');
        try { await state.contextJsonTree.expandAll(); }
        finally { treeAction.disabled = false; treeAction.textContent = t('json.expand'); }
      }
      return;
    }
    const exportAction = event.target.closest('[data-context-json]');
    if (exportAction && state.contextInspection) {
      const context = state.contextInspection;
      const status = els.contextInspector.querySelector('.cx-copy-status');
      if (exportAction.dataset.contextJson === 'download') {
        downloadJsonValue(buildContextExport(context), `codex-context-${context.position + 1}-${context.scope}.json`);
        status.textContent = t('json.downloaded');
        return;
      }
      const source = formatContextJson(context);
      exportAction.disabled = true;
      try {
        await writeClipboardText(source);
        exportAction.textContent = t('json.copied');
        status.textContent = t(context.scope === 'linked' ? 'json.contextCopied' : 'json.requestCopied', { count: source.length.toLocaleString() }) + (context.scope === 'linked' && context.chain.issues.length ? ` · ${t('json.incomplete')}` : '');
      } catch (error) {
        exportAction.textContent = t('json.retryCopy');
        status.textContent = `${t('json.copyFailed')}: ${error.message}`;
      } finally {
        exportAction.disabled = false;
      }
      return;
    }
    const scope = event.target.closest('[data-context-scope]');
    if (scope) {
      state.contextScope = scope.dataset.contextScope;
      if (state.contextNode !== 'json') state.contextNode = 'overview';
      state.contextQuery = '';
      renderContextInspector();
      return;
    }
    const request = event.target.closest('[data-context-request]');
    if (request) {
      state.selectedEventId = request.dataset.contextRequest;
      els.followEvents.checked = false;
      if (state.contextNode !== 'json') state.contextNode = 'overview';
      state.contextQuery = '';
      renderEventList();
      renderEventDetail();
      els.contextInspector.querySelector('.cx-reader')?.scrollTo(0, 0);
      return;
    }
    const node = event.target.closest('[data-context-node]');
    const group = event.target.closest('[data-context-group]');
    if (node || group) {
      event.preventDefault();
      state.contextView = group?.dataset.contextGroup || state.contextView;
      state.contextNode = node?.dataset.contextNode || `group:${state.contextView}`;
      renderContextInspector();
      els.contextInspector.querySelector('.cx-reader')?.scrollTo(0, 0);
      if (window.matchMedia('(max-width: 760px)').matches) {
        const directory = els.contextInspector.querySelector('.cx-directory');
        if (directory) directory.open = false;
        els.contextInspector.querySelector('.cx-body')?.scrollTo(0, 0);
        els.contextInspector.querySelector('.cx-reader')?.focus({ preventScroll: true });
      } else {
        const selection = group
          ? els.contextInspector.querySelector('.cx-group [aria-current="true"]')
          : els.contextInspector.querySelector(`.cx-directory [data-context-node="${state.contextNode}"]`);
        if (selection && (group || !node?.closest('.cx-directory'))) {
          const directory = selection.closest('.cx-group');
          if (directory) directory.open = true;
          const nav = selection.closest('.cx-navigation');
          const target = group && directory?.offsetHeight < nav.clientHeight ? directory : selection;
          target.scrollIntoView({ block: 'nearest' });
        }
        (selection || els.contextInspector.querySelector('.cx-reader'))?.focus({ preventScroll: true });
      }
      return;
    }
    const copy = event.target.closest('[data-context-copy]');
    if (copy) {
      const selected = state.contextNodes?.find((entry) => entry.id === copy.dataset.contextCopy);
      try {
        await writeClipboardText(readableContextText(selected?.value));
        copy.textContent = t('run.copied');
      } catch { copy.textContent = t('run.copyFailed'); }
      return;
    }
    const jump = event.target.closest('[data-context-scroll]');
    if (jump) { document.getElementById(jump.dataset.contextScroll)?.scrollIntoView({ block: 'start' }); return; }
    const button = event.target.closest('[data-context-part]');
    const context = state.contextInspection;
    if (!button || !context) return;
    const [part, index] = button.dataset.contextPart.split(':');
    const value = part === 'body' ? context.body : part === 'instructions' ? context.body.instructions ?? null
      : part === 'input' ? context.input[Number(index)] : part === 'tools' ? context.tools
      : part === 'tool' ? context.tools[Number(index)] : part === 'system' ? context.systemPrompt[Number(index)]
      : part === 'skill' ? context.skills[Number(index)] : part === 'toolIO' ? context.toolIO[Number(index)]
      : part === 'change' ? context.changes[Number(index)] : context.parameters;
    openJsonModal({ title: `模型请求 ${context.position + 1} · ${button.textContent}`, value, rootLabel: part });
  });
  els.fixRunModel.addEventListener('click', () => {
    setAppTab('input');
    setModelPickerOpen(true);
    els.customModel.focus();
  });
  els.followEvents.addEventListener('change', () => {
    if (els.followEvents.checked) {
      state.selectedEventId = latestSurfacedEvent(traceEvents())?.id || null;
      renderEventList();
      renderEventDetail();
    }
  });
  els.traceSearch.addEventListener('input', () => {
    state.search = els.traceSearch.value.trim();
    renderEventList();
  });
  els.clearTraceSearch.addEventListener('click', () => {
    els.traceSearch.value = '';
    state.search = '';
    state.filter = 'all';
    for (const button of document.querySelectorAll('.filter')) {
      button.classList.toggle('active', button.dataset.filter === 'all');
    }
    renderEventList();
    els.traceSearch.focus();
  });
  els.exportTrace.addEventListener('click', () => downloadTrace(false));
  els.exportFilteredTrace.addEventListener('click', () => downloadTrace(true));
  document.querySelector('.trace-statistics').addEventListener('toggle', event => {
    if (event.currentTarget.open) renderStats(state.stats);
  });
  document.querySelector('#traceSessionScope').addEventListener('change', event => {
    state.traceScope = event.target.value === 'all' ? 'all' : 'conversation';
    renderStats(state.stats);
    resetTraceSelection();
    renderTraceIdentity();
    renderEventList();
    renderEventDetail();
    renderRunError();
  });
  connectSocket();

  fetch('/api/status')
    .then((res) => res.json())
    .then((payload) => {
      // A slow bootstrap GET must not rewind newer WebSocket state.
      if (!state.snapshotReady) {
        renderViewerVersion(payload.version);
        state.activeRunId = Number(payload.runId || 0);
        renderStatus(payload.status || {});
        acceptNativeSession(payload.native_session);
        if (payload.capture) renderCaptureStatus(payload.capture);
        renderStats(payload.stats || {});
        renderProxy(payload.proxy || {});
        renderSystemDefaults(payload.defaults || null);
      }
      return Promise.allSettled([
        refreshWorkspaceCheck({ silent: true, cwd: currentWorkdir() || payload.status?.cwd, autoMirror: false }),
        refreshWorkspaceTree({ silent: true })
      ]);
    })
    .catch(() => setNote('无法获取初始状态', true));

  els.runTask.addEventListener('click', () => {
    if (state.startPending || state.runnerState === 'running') stopCurrentRun();
    else runTask();
  });
  els.newSession.addEventListener('click', startNewConversationSession);
  els.conversationThread.addEventListener('click', (event) => {
    const restore = event.target.closest('[data-restore-turn]');
    if (restore) {
      if (rejectBusySubmission()) return;
      if (els.task.value.trim() || state.attachments.length) { composerFeedback.show(t('session.restoreBlocked')); return; }
      const turn = state.conversation.turns[Number(restore.dataset.restoreTurn)];
      if (!turn) return;
      // A failed pre-session launch has no native thread to resume. Keep its
      // record in history instead of replaying it as a synthetic conversation.
      if (needsNativeSession(state.conversation) && !clearConversationMemory()) return;
      els.task.value = turn.user || '';
      state.attachments = persistedAttachments(turn.attachments).map(file => ({ ...file, status: 'ready', error: null }));
      renderAttachments();
      setAppTab('input');
      composerFeedback.show(t('session.restoredInput'));
      els.task.focus();
      return;
    }
    const target = event.target.closest('[data-open-tool-trace]');
    if (!target) return;
    const events = conversationEvents();
    const runId = Number(target.dataset.openToolTrace);
    const request = generationForRun(events, runId);
    const selected = request || events.findLast(e => e.runId === runId && e.type === 'item.completed')
      || events.findLast(e => e.runId === runId);
    if (!selected) return;
    state.traceScope = 'conversation';
    document.querySelector('#traceSessionScope').value = 'conversation';
    resetTraceSelection();
    els.followEvents.checked = false;
    state.selectedEventId = selected.id;
    state.contextNode = 'harness';
    renderTraceIdentity();
    setAppTab('visualization');
    setViewerTab('request');
    els.contextInspector.querySelector('.cx-reader, .cv-local-trace')?.scrollTo(0, 0);
  });
  els.start.addEventListener('click', startCommand);
  els.stop.addEventListener('click', stopCurrentRun);
  els.clearEvents.addEventListener('click', clearEvents);
  els.mirrorWorkspace.addEventListener('click', mirrorCurrentWorkspace);
  els.recheckWorkspace.addEventListener('click', () => refreshWorkspaceCheck({ silent: false }));
  els.workspaceTreeRefresh?.addEventListener('click', () => {
    refreshWorkspaceTree({ silent: false }).catch((error) => {
      setNote(String(error.message || error), true);
    });
  });
  els.workspaceTree?.addEventListener('click', handleWorkspaceTreeClick);
  els.workspaceTree?.addEventListener('keydown', handleWorkspaceTreeKeydown);
  els.workspaceTreeCollapse.addEventListener('click', () => {
    state.workspaceTreeExpanded = fileTreeToggleState(state.workspaceTreeExpanded).nextExpanded;
    renderWorkspaceTree();
  });
}

async function downloadTrace(filtered) {
  liveBatch.flush();
  const events=traceEvents().slice();
  const scope=state.traceScope, session=state.conversation.viewer_session_id;
  const options = {
    runId: scope === 'all' ? state.activeRunId : state.conversation.pendingTurn?.run_id || state.conversation.turns.at(-1)?.run_id || null,
    stats: scope === 'all' ? state.stats : retainedStats(events),
    statsScope: scope === 'all' ? 'all-captured-runs' : 'retained-conversation',
    capture: state.capture, query: state.search, category: state.filter, filtered
  };
  const trace = buildTraceExport(events, options);
  trace.conversation_scope = scope;
  trace.viewer_session_id = scope === 'conversation' ? session : null;
  trace.native_thread_id = scope === 'conversation' ? nativeThreadId(state.conversation) : null;
  let blob;
  try {
    blob = await traceBlob(trace, loadRawEvent);
  } catch (error) { setNote(error.message,true); return; }
  if (state.traceScope!==scope || state.conversation.viewer_session_id!==session) return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  const scopeName = state.traceScope === 'all' ? 'all-captures' : `conversation-${String(state.conversation.viewer_session_id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  anchor.download = `codex-viewer-${scopeName}-${filtered ? 'filtered' : 'trace'}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setNote(`已导出 ${trace.exported_event_count} 条事件。`);
}

document.addEventListener('codex-viewer:localechange', () => {
  const scroll = els.conversationThread.scrollTop;
  renderCaptureStatus();
  const placeholder = els.proxyConnectCommand.dataset.placeholder;
  if (placeholder) els.proxyConnectCommand.textContent = t(placeholder);
  renderConversationStatus();
  els.conversationThread.scrollTop = scroll;
  renderModelPickerState();
  if (state.contextRendered) state.contextRendered.key = null;
  renderContextInspector();
});

window.addEventListener('beforeunload', () => {
  clearInterval(contextPollTimer);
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
