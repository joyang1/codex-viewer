import express from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import { accessSync, statSync, constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { WebSocketServer, WebSocket } from 'ws';
import { isLikelyTaskText } from './live/command.js';
import { TerminalSession, inspectWorkspace, mirrorWorkspace } from './live/terminal-session.js';
import { AppServerSession } from './live/app-server-session.js';
import { accumulateCodexStats, createCodexEventParser, defaultCodexStats } from './live/codex-events.js';
import { createDelivery, streamSnapshot } from './live/event-delivery.js';
import { deriveModelTraceEvents } from './live/model-trace.js';
export { deriveModelTraceEvents };
import { DirectBackendProxy } from './live/direct-proxy.js';
import { checkUpstreamTls } from './live/proxy/tls-check.js';
import { routeCodexCommand } from './live/inference-route.js';
import { DEFAULT_MAX_BODY_BYTES, DEFAULT_MAX_WS_BYTES, DEFAULT_MAX_JSON_BYTES } from './live/proxy/constants.js';
import { readLocalModels } from './live/local-models.js';
import { resolveCodexBinary } from './live/codex-binary.js';
import { createNativeContextReader, nativeThreadIdPattern } from './live/native-context.js';
import { createNativeTraceReader } from './live/native-trace.js';
import { createCaptureBuffer } from './live/capture-buffer.js';
import { countEvidenceDrops } from '../public/capture-retention.js';
import { openCaptureStore } from './live/capture-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const publicDir = path.resolve(projectRoot, 'public');
const require = createRequire(import.meta.url);
const { version } = require('../package.json');
const defaultCodexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const defaultCodexConfigPath = path.join(defaultCodexHome, 'config.toml');

function safeJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

function send(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }

  ws.send(JSON.stringify(payload));
}

function shellArg(text) {
  return `'${String(text || '').replace(/'/g, `'"'"'`)}'`;
}

function isoNow() {
  return new Date().toISOString();
}

function truncateText(text, limit = 160) {
  const value = String(text || '');
  if (value.length <= limit) {
    return value;
  }
  return `${value.slice(0, limit)}...`;
}

export function parseCodexConfigDefaults(text) {
  const defaults = {
    model: null,
    model_reasoning_effort: null
  };

  let inSection = false;
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    if (trimmed.startsWith('[')) {
      inSection = true;
      continue;
    }
    if (inSection) {
      continue;
    }
    // An explicit default ChatGPT URL still belongs on the standard proxy path.
    const base = trimmed.match(/^openai_base_url\s*=\s*(['"])(https?:\/\/[^'"]+)\1/);
    if (base && !/^https:\/\/chatgpt\.com\/backend-api\/codex\/?$/.test(base[2])) defaults.custom_inference = true;
    const window = trimmed.match(/^model_context_window\s*=\s*\+?([1-9](?:_?\d)*)\s*(?:#.*)?$/);
    if (window) {
      const tokens = Number(window[1].replaceAll('_', ''));
      if (Number.isSafeInteger(tokens)) defaults.model_context_window = tokens;
      continue;
    }
    const match = trimmed.match(/^([A-Za-z0-9_.-]+)\s*=\s*"([^"]*)"$/);
    if (!match) {
      continue;
    }
    const key = match[1];
    const value = match[2].trim() || null;
    if (key === 'model') {
      defaults.model = value;
    } else if (key === 'model_reasoning_effort') {
      defaults.model_reasoning_effort = value;
    }
  }

  return defaults;
}

async function readCodexConfigDefaults(configPath = defaultCodexConfigPath) {
  try {
    const text = await fs.readFile(configPath, 'utf8');
    return {
      ...parseCodexConfigDefaults(text),
      source: configPath
    };
  } catch {
    return {
      model: null,
      model_reasoning_effort: null,
      source: configPath
    };
  }
}

function appendSkipGitRepoCheck(command) {
  const source = String(command || '');
  if (!source.trim()) {
    return source;
  }

  if (source.includes('--skip-git-repo-check')) {
    return source;
  }

  return `${source} --skip-git-repo-check`;
}

export function resolveRequestedModel(model, defaultModel = '') {
  const requested = typeof model === 'string' ? model.trim() : '';
  if (requested) {
    return requested;
  }
  return typeof defaultModel === 'string' ? defaultModel.trim() : '';
}

function validateNativeTask(message) {
  if (message.conversation || message.compact_request || message.slash_command === '/compact') {
    throw new Error('Legacy context replay is disabled. Refresh the viewer and start a native Codex conversation; history must be managed by Codex, not prompt text.');
  }
  if (message.thread_id != null && (typeof message.thread_id !== 'string' || !nativeThreadIdPattern.test(message.thread_id))) {
    throw new Error('Invalid native Codex thread ID. Refusing to start a replacement conversation.');
  }
}

function buildResolvedTaskPrompt(message) {
  const attachments = normalizeSessionAttachments(message?.attachments);
  const explicit = String(message?.command || '').trim();
  const taskInput = String(message?.task || '').trim();
  const sourceTask = taskInput || (explicit && isLikelyTaskText(explicit) ? explicit : '');
  if (!sourceTask && !attachments.length) {
    return '';
  }
  return buildTaskPromptWithAttachments(sourceTask, attachments.filter((attachment) => attachment.kind !== 'image'));
}

export function buildStartCommand(message, codexBin, options = {}) {
  validateNativeTask(message);
  const explicit = String(message.command || '').trim();
  const model = resolveRequestedModel(message?.model, options?.defaultModel);
  if (explicit) {
    if (!String(message.task || '').trim() && isLikelyTaskText(explicit)) {
      const prompt = buildResolvedTaskPrompt(message);
      let command = `${shellArg(codexBin || 'codex')} exec${message.thread_id ? ' resume' : ''} --json`;
      if (model) {
        command += ` -m ${shellArg(model)}`;
      }
      for (const image of normalizeSessionAttachments(message.attachments).filter((entry) => entry.kind === 'image')) command += ` --image ${shellArg(image.path)}`;
      command = `${appendSkipGitRepoCheck(command)} --`;
      if (message.thread_id) command += ` ${shellArg(message.thread_id)}`;
      command += ` ${shellArg(prompt)}`;
      return command;
    }
    return explicit;
  }

  const task = buildResolvedTaskPrompt(message);
  if (!task && !normalizeSessionAttachments(message.attachments).length) {
    return shellArg(codexBin || 'codex');
  }

  let command = `${shellArg(codexBin || 'codex')} exec${message.thread_id ? ' resume' : ''} --json`;
  if (model) {
    command += ` -m ${shellArg(model)}`;
  }
  for (const image of normalizeSessionAttachments(message.attachments).filter((entry) => entry.kind === 'image')) command += ` --image ${shellArg(image.path)}`;
  // --image is variadic. End options before the thread ID and prompt so neither
  // becomes an image path (and prompts beginning with '-' stay literal).
  command = `${appendSkipGitRepoCheck(command)} --`;
  if (message.thread_id) command += ` ${shellArg(message.thread_id)}`;
  command += ` ${shellArg(task)}`;
  return command;
}

function shouldCloseStdin(message, command) {
  if (message && message.closeStdin === true) {
    return true;
  }

  if (message && typeof message.task === 'string' && message.task.trim()) {
    return true;
  }

  const normalized = String(command || '').toLowerCase();
  if (normalized.includes(' exec ') && normalized.includes('--json')) {
    return true;
  }

  return false;
}

function buildProxyEnv(proxyStatus) {
  if (!proxyStatus.enabled) return {};
  const bypass = [process.env.NO_PROXY, process.env.no_proxy, 'localhost,127.0.0.1,::1'].filter(Boolean).join(',');
  return { NO_PROXY:bypass, no_proxy:bypass };
}

function selectWorkspaceCwd(value, fallbackCwd) {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }

  return fallbackCwd;
}

function normalizeWorkspaceRelative(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw === '.' || raw === './') {
    return '';
  }
  return raw.replaceAll('\\', '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

function resolveWorkspaceTarget(rootCwd, relative = '') {
  const root = path.resolve(String(rootCwd || process.cwd()));
  const normalizedRelative = normalizeWorkspaceRelative(relative);
  const target = path.resolve(root, normalizedRelative || '.');
  const distance = path.relative(root, target);
  if (distance.startsWith('..') || path.isAbsolute(distance)) {
    throw new Error('relative path escapes workspace root');
  }
  return {
    root,
    relative: normalizedRelative,
    target
  };
}

async function listWorkspaceDirectory(rootCwd, relative = '', { maxEntries = 300 } = {}) {
  const resolved = resolveWorkspaceTarget(rootCwd, relative);
  const stat = await fs.stat(resolved.target).catch((error) => {
    if (error?.code === 'ENOENT') {
      throw new Error(`path not found: ${resolved.target}`);
    }
    throw error;
  });

  if (!stat.isDirectory()) {
    throw new Error(`path is not a directory: ${resolved.target}`);
  }

  const dirents = await fs.readdir(resolved.target, { withFileTypes: true });
  const sorted = dirents
    .filter((entry) => entry.name !== '.DS_Store')
    .sort((left, right) => {
      const leftDir = left.isDirectory();
      const rightDir = right.isDirectory();
      if (leftDir !== rightDir) {
        return leftDir ? -1 : 1;
      }
      return left.name.localeCompare(right.name, 'en', { sensitivity: 'base' });
    });

  const limited = sorted.slice(0, Math.max(1, maxEntries));
  const entries = limited.map((entry) => {
    const entryRelative = normalizeWorkspaceRelative(path.posix.join(resolved.relative, entry.name));
    return {
      name: entry.name,
      type: entry.isDirectory() ? 'directory' : 'file',
      relative: entryRelative,
      path: path.join(resolved.root, entryRelative)
    };
  });

  return {
    root: resolved.root,
    relative: resolved.relative,
    path: resolved.target,
    entries,
    truncated: sorted.length > limited.length
  };
}

function sanitizeAttachmentName(value, fallback = 'attachment') {
  const base = path.basename(String(value || fallback).trim() || fallback);
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return cleaned || fallback;
}

function normalizeSessionAttachments(input) {
  if (!Array.isArray(input)) {
    return [];
  }

  return input
    .map((entry, index) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      const recordPath = typeof entry.path === 'string' ? entry.path.trim() : '';
      if (!recordPath) {
        return null;
      }
      const originalName = typeof entry.original_name === 'string' ? entry.original_name.trim() : '';
      const name = sanitizeAttachmentName(entry.name || originalName || path.basename(recordPath), `attachment-${index + 1}`);
      const kind = entry.kind === 'image' ? 'image' : 'file';
      const size = Number.isFinite(entry.size) ? Number(entry.size) : null;
      const mime_type = typeof entry.mime_type === 'string' ? entry.mime_type.trim() : '';
      return {
        id: typeof entry.id === 'string' ? entry.id : `attachment-${index + 1}`,
        name,
        original_name: originalName || name,
        kind,
        path: recordPath,
        size,
        mime_type
      };
    })
    .filter(Boolean);
}

function formatAttachmentSize(size) {
  const value = Number(size);
  if (!Number.isFinite(value) || value <= 0) {
    return '';
  }
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildTaskPromptWithAttachments(task, attachments = []) {
  const prompt = String(task || '').trim();
  const normalizedAttachments = normalizeSessionAttachments(attachments);
  if (!normalizedAttachments.length) {
    return prompt;
  }

  const attachmentLines = normalizedAttachments.map((attachment) => {
    const meta = [attachment.kind];
    if (attachment.mime_type) {
      meta.push(attachment.mime_type);
    }
    if (attachment.size) {
      const sizeText = formatAttachmentSize(attachment.size);
      if (sizeText) {
        meta.push(sizeText);
      }
    }
    return `- ${attachment.original_name || attachment.name} (${meta.join(', ')}): ${attachment.path}`;
  });

  return [
    prompt,
    '',
    'Attached local inputs for this request:',
    ...attachmentLines,
    '',
    'Use these local files directly when relevant. If an attachment is an image, inspect that image before answering.'
  ].join('\n');
}

function decodeAttachmentContent(file) {
  const base64 = file?.content_base64;
  if (typeof base64 !== 'string' || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw new Error('附件编码无效，请重新选择文件。');
  }
  const content = Buffer.from(base64, 'base64');
  if (content.toString('base64') !== base64) throw new Error('附件编码不完整，请重新上传。');
  return content;
}

export async function storeAttachments(files, { rootDir }) {
  const normalized = Array.isArray(files) ? files : [];
  if (!normalized.length) {
    return [];
  }
  if (normalized.length > 20) throw new Error('每批最多上传 20 个附件。');
  let total = 0;
  const decoded = normalized.map((file, index) => {
    const content = decodeAttachmentContent(file);
    total += content.byteLength;
    if (total > 20 * 1024 * 1024) throw new Error('每批附件合计不能超过 20 MB，请分批上传。');
    const originalName = String(file?.name || `attachment-${index + 1}`);
    const ext = path.extname(path.basename(originalName)).replace(/[^A-Za-z0-9.]/g, '').slice(0, 16);
    const stem = sanitizeAttachmentName(path.basename(originalName, path.extname(originalName)), 'attachment');
    const prefix = `${String(index + 1).padStart(2, '0')}-`;
    const name = `${prefix}${stem.slice(0, 140 - prefix.length - ext.length)}${ext}`;
    const pdf = content.subarray(0, 1024).includes(Buffer.from('%PDF-'));
    if (!pdf && (/\.pdf$/i.test(originalName) || file?.type === 'application/pdf')) {
      throw new Error(`${originalName} 不是可识别的 PDF 文件，请检查文件是否损坏或为空。`);
    }
    return { file, content, originalName, name, pdf };
  });

  const batchId = randomUUID();
  const batchDir = path.join(rootDir, batchId);
  await fs.mkdir(batchDir, { recursive: true, mode: 0o700 });

  const stored = [];
  try {
    for (const [index, { file, content, originalName, name: finalName, pdf }] of decoded.entries()) {
      const target = path.join(batchDir, finalName);
      await fs.writeFile(target, content, { mode: 0o600, flag: 'wx' });
      stored.push({
        id: `upload-${batchId}-${index + 1}`,
        batch_id: batchId,
        name: finalName,
        original_name: originalName,
        kind: !pdf && file?.kind === 'image' ? 'image' : 'file',
        path: target,
        size: content.byteLength,
        mime_type: pdf ? 'application/pdf' : typeof file?.type === 'string' ? file.type : '',
        delivery: !pdf && file?.kind === 'image' ? 'native-image' : 'local-path'
      });
    }
    await fs.writeFile(path.join(batchDir, 'manifest.json'), JSON.stringify({ created_at: isoNow(), attachments: stored }, null, 2), { mode: 0o600 });
    return stored;
  } catch (error) {
    await fs.rm(batchDir, { recursive: true, force: true });
    throw error;
  }
}

export function assertReadableAttachments(attachments = []) {
  if (!Array.isArray(attachments)) throw new Error('附件列表无效，请重新添加。');
  for (const attachment of attachments) {
    const name = String(attachment?.original_name || attachment?.name || '附件');
    try {
      if (!path.isAbsolute(attachment?.path || '') || !statSync(attachment.path).isFile()) throw new Error('not a file');
      accessSync(attachment.path, fsConstants.R_OK);
    } catch {
      throw new Error(`${name} 的本地文件已丢失或不可读，请移除后重新上传。任务未发送。`);
    }
  }
}

export async function startServer({ host = '127.0.0.1', port = 3789, options = {} } = {}) {
  const runner = options.runner ?? 'app-server';
  if (!['app-server', 'exec'].includes(runner)) throw new Error('Expected --runner app-server or exec.');
  const codexBin = resolveCodexBinary(options.codexBin);
  const app = express();
  const maxEvents = Number.parseInt(String(options.maxEvents || 3000), 10);
  const attachmentRoot = path.resolve(String(options.attachmentDir || path.join(os.tmpdir(), 'codex-viewer-inputs')));
  const configPath = String(options.configPath || path.join(options.codexHome || defaultCodexHome, 'config.toml'));
  let systemDefaults = await readCodexConfigDefaults(configPath);

  let events = [];
  let stats = defaultCodexStats();
  let activeRunId = 0;
  let activeSubmissionId = null;
  let parser = null;
  let localEventSeq = 0;
  let nativeSession = null;
  let droppedEvents = 0;
  let droppedContextEvents = 0;
  let truncatedPayloads = 0;
  let decodeErrors = 0;
  const readNativeContext = createNativeContextReader(path.join(options.codexHome || defaultCodexHome, 'sessions'));
  const readNativeTrace = createNativeTraceReader(path.join(options.codexHome || defaultCodexHome, 'sessions'));
  const nativeSnapshots = new Map();
  const byteLimit = Number(options.maxCaptureBytes) || 256*1024*1024;
  const captureStore = await openCaptureStore(options.captureFile, { journalLimit: Math.min(byteLimit,32*1024*1024) });
  if (captureStore?.initial) {
    const saved = captureStore.initial;
    events = saved.events;
    activeRunId = events.reduce((max, event) => Math.max(max, Number(event.runId) || 0), Number(saved.runId) || 0);
    localEventSeq = events.reduce((max, event) => Math.max(max, Number(event.id.match(/^local-\d+-(\d+)$/)?.[1]) || 0), 0);

    nativeSession = saved.native_session || null;
    droppedEvents = Number(saved.capture?.dropped_events) || 0;
    // Older snapshots did not distinguish critical eviction. Keep it unknown.
    droppedContextEvents = saved.capture?.dropped_context_events ?? (droppedEvents ? null : 0);
    truncatedPayloads = Number(saved.capture?.truncated_payloads) || 0;
    decodeErrors = Number(saved.capture?.decode_errors) || 0;
  }

  const buffer = createCaptureBuffer(events, maxEvents, byteLimit);
  droppedEvents += buffer.initialDrops.length;
  if (droppedContextEvents != null) droppedContextEvents += countEvidenceDrops(buffer.initialDrops, events);
  buffer.initialDrops.length = 0;
  stats = events.reduce(accumulateCodexStats, defaultCodexStats());
  for (const event of events) {
    if (event.type === 'native.context') nativeSnapshots.set(event.payload.thread_id, JSON.stringify(event.payload));
  }

  function checkpointCapture() {
    captureStore?.schedule(() => ({ events, runId: activeRunId, native_session: nativeSession,
      capture: { dropped_events: droppedEvents, dropped_context_events: droppedContextEvents, truncated_payloads: truncatedPayloads, decode_errors: decodeErrors } }));
  }

  function captureStatus() {
    return { retained_bytes: buffer.bytes, max_bytes: byteLimit, retained_events: events.length, dropped_events: droppedEvents, dropped_context_events: droppedContextEvents, truncated_payloads: truncatedPayloads, decode_errors: decodeErrors, max_events: maxEvents, context_retention: 'session', persistence: captureStore?.status() || { enabled: false } };
  }

  let threadFailure = null;
  let turnFailure = null;
  function resetTimeline(runId) {
    activeRunId = runId;
    threadFailure = null;
    turnFailure = null;
    if (proxyStatus.enabled) proxyStatus = { ...proxyStatus, upstream_state:'unknown', error:null,
      upstream_error:null, upstream_error_code:null, upstream_error_at:null };
    parser = createCodexEventParser({
      runId,
      onEvent(event) {
        if (threadFailure || runId !== activeRunId) return;
        if (event.stream === 'stdout' && nativeSession?.run_id === runId) {
          if (event.type === 'thread.started') {
            const threadId = event.payload?.thread_id;
            if (typeof threadId !== 'string' || !nativeThreadIdPattern.test(threadId) ||
                (nativeSession.thread_id && nativeSession.thread_id.toLowerCase() !== threadId.toLowerCase())) {
              // A single read can contain both thread.started and its first answer.
              threadFailure = 'Codex returned a different or invalid thread ID. The requested session was not replaced.';
              terminal.stop({ internal: true });
              return;
            }
            nativeSession = { ...nativeSession, thread_id: threadId };
            broadcast({ type: 'native.session', native_session: nativeSession });
          }
          if (event.type === 'turn.started' && event.payload?.source === 'app-server') {
            nativeSession.turn_id = event.payload.turn_id;
          }
          if (event.type === 'turn.failed') {
            const error = event.payload?.error;
            const detail = typeof error === 'string' ? error : error?.message || event.payload?.message;
            turnFailure = String(detail || 'Codex turn failed.').slice(-4096);
          }
          if (event.type === 'turn.completed') turnFailure = null;
        }
        pushEvent(event);
      }
    });
  }

  let lastUpstreamOrigin;
  let activeTlsCheck;
  let proxyStatus = {
    enabled: false,
    error: null,
    upstream_state: 'unknown',
    upstream_error: null,
    upstream_error_code: null,
    upstream_error_at: null
  };

  const proxy = new DirectBackendProxy({
    host: '127.0.0.1',
    port: Number.parseInt(String(options.proxyPort ?? 0), 10),
    maxBodyBytes: Number.parseInt(String(options.proxyMaxBodyBytes || DEFAULT_MAX_BODY_BYTES), 10),
    maxWsBytes: Number.parseInt(String(options.proxyMaxWsBytes || DEFAULT_MAX_WS_BYTES), 10),
    maxJsonBytes: Number.parseInt(String(options.proxyMaxJsonBytes || DEFAULT_MAX_JSON_BYTES), 10),
    upstreamTimeoutMs: options.upstreamTimeoutMs,
    responseTimeoutMs: options.responseTimeoutMs,
    openAiOrigin: options.openAiOrigin, chatgptOrigin: options.chatgptOrigin,
    getRunId: () => terminal.getStatus().state === 'running' ? activeRunId : 0,
    getAppRunId: exchange => appServer.runForExchange(exchange),
    onEvent(event) {
      if (!threadFailure || event.runId !== activeRunId) pushEvent(event);
    },
    onUpstreamStatus(status) {
      if (status.runId !== activeRunId && (status.runId || terminal.getStatus().state === 'running')) return;
      lastUpstreamOrigin = new URL(status.url).origin;
      const failed = status.state === 'error';
      proxyStatus = { ...proxyStatus, error:null, upstream_state:status.state, upstream_error: failed ? status.summary : null,
        upstream_error_code:failed ? status.code : null, upstream_error_at:failed ? status.at : null };
      broadcast({ type:'proxy.status', proxy:proxyStatus });
    }
  });

  proxy.eventSeq = events.reduce((max, event) => Math.max(max, Number(event.id.match(/^network-\d+-(\d+)$/)?.[1]) || 0), 0);

  let failedRunRecorded = null;
  const callbacks = {
    codexBin,
    defaultCwd: path.resolve(String(options.workdir || process.cwd())),
    onOutput(output) {
      if (parser && (output.stream === 'stdout' || output.stream === 'stderr')) {
        parser.feed(output.data, output.stream);
      }
      if (!threadFailure) broadcast({ type: 'output', output });
    },
    onStatus(status) {
      if (parser && status.state !== 'running') {
        parser.flush();
      }
      if (status.state !== 'running' && !status.stopRequested && (threadFailure || turnFailure)) {
        terminal.status.state = status.state = 'failed';
        terminal.status.error = status.error = threadFailure || turnFailure;
      }
      if (status.state === 'failed') {
        const rejected = /^HTTP_4(?!08)\d\d$/.test(proxyStatus.upstream_error_code);
        const outcome = !threadFailure && !rejected && proxyStatus.upstream_state === 'error' ? 'network_error' : 'failed';
        terminal.status.outcome = status.outcome = outcome;
      }
      if (status.state === 'failed' && failedRunRecorded !== activeRunId) {
        failedRunRecorded = activeRunId;
        pushLocalEvent({ category: 'error', type: 'session.failed',
          summary: status.error || `Codex exited with code ${status.exitCode ?? 'unknown'}`,
          payload: { outcome:status.outcome, error: status.error || `Codex exited with code ${status.exitCode ?? 'unknown'}`, exit_code: status.exitCode, signal: status.signal } });
      }
      if (status.state === 'exited' && status.outcome === 'completed') {
        pushLocalEvent({type:'session.completed',summary:'Run completed'});
      }
      if (status.outcome === 'interrupted') {
        pushLocalEvent({ type: 'session.interrupted', summary: 'Process interrupted', payload: { signal: status.signal } });
      }
      broadcast({ type: 'status', runId:activeRunId, status });
    }
  };
  const shell = new TerminalSession(callbacks);
  const appServer = new AppServerSession({
    ...callbacks, version, codexHome: options.codexHome,
    onApproval: approval => broadcast({ type: 'app.approval', approval }),
    onDelta: (runId, itemId, delta) => broadcast({ type: 'app.delta', runId, itemId, delta })
  });
  let terminal = runner === 'app-server' ? appServer : shell;
  const sockets = new Set();

  resetTimeline(activeRunId);

  const { broadcast, snapshot, send:sendOrdered } = createDelivery(sockets);

  function retain(event) {
    const evicted = buffer.add(event);
    droppedEvents += evicted.length;
    if (droppedContextEvents != null) droppedContextEvents += countEvidenceDrops(evicted, events);
    for (const old of evicted) {
      if (old.type === 'native.context' && nativeSnapshots.get(old.payload.thread_id) === JSON.stringify(old.payload)) {
        nativeSnapshots.delete(old.payload.thread_id);
      }
    }
    stats = accumulateCodexStats(stats,event);
    broadcast({ type:'codex.event',event,evicted_event_ids:evicted.map(e=>e.id),stats,capture:captureStatus() });
  }

  function pushEvent(event) {
    if (event.body_truncated || event.body_json_truncated) truncatedPayloads++;
    if (event.body_decode_error) decodeErrors++;
    retain(event);
    for (const derived of deriveModelTraceEvents(event,{runId:event.runId ?? activeRunId,nextSeq:()=>++localEventSeq})) retain(derived);
    checkpointCapture();
  }

  function pushLocalEvent(partial) {
    localEventSeq += 1;
    pushEvent({
      id: `local-${activeRunId}-${localEventSeq}`,
      runId: activeRunId,
      seq: localEventSeq,
      timestamp: isoNow(),
      stream: 'system',
      category: 'system',
      ...partial
    });
  }

  app.use(express.json({ limit: String(options.jsonLimit || '32mb') }));
  app.use((error, _req, res, next) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: '附件请求过大，每批文件合计最多 20 MB，请分批上传。' });
    if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: '请求 JSON 无效，请重新上传。' });
    next(error);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version });
  });

  app.get('/api/native-trace', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        req.get('X-Codex-Viewer') !== 'native-trace') return res.sendStatus(403);
    const trace = await readNativeTrace(events, Number(req.query.run_id), req.query.submission_id);
    if (!trace) return res.status(404).json({ available: false });
    res.json(trace);
  });

  app.get('/api/native-context', async (req, res) => {
    const threadId = nativeSession?.thread_id;
    const runId = nativeSession?.run_id;
    if (!threadId || req.query.thread_id !== threadId) return res.status(404).json({ available: false });
    // The rollout file can still describe the preceding turn. Prefer the
    // live usage notification and never relabel an old count as this run.
    const appTurn = nativeSession.runner === 'app-server';
    const liveUsage = () => events.findLast(e => e.runId === runId && e.type === 'native.context' &&
      e.payload?.thread_id === threadId && e.payload.source === 'app-server')?.payload;
    res.set('Cache-Control', 'no-store');
    if (appTurn && !nativeSession.turn_id) return res.json({ available: false });
    const context = (appTurn && liveUsage()) || await readNativeContext(threadId, nativeSession.turn_id);
    if (nativeSession?.thread_id !== threadId || nativeSession?.run_id !== runId) return res.status(409).json({ available: false });
    if (appTurn) {
      const current = liveUsage();
      if (current) return res.json({ available: true, context: current });
    }
    if (context) {
      // A resumed thread may still end with the previous turn's token_count.
      const key = JSON.stringify(context);
      if (key !== nativeSnapshots.get(threadId)) {
        nativeSnapshots.set(threadId, key);
        pushLocalEvent({ type: 'native.context', category: 'system', summary: 'Native Codex context window snapshot', payload: context });
      }
    }
    res.json({ available: Boolean(context), context });
  });

  app.get('/api/proxy/connection', (_req, res) => {
    const route = routeCodexCommand(shellArg(codexBin), { proxy, enabled: proxyStatus.enabled, configPath, codexBin, runId: 0 });
    res.json({
      base_url: proxyStatus.base_url || null,
      command: route.injected ? route.command : null,
      capture_issue: route.issue,
      capture: captureStatus()
    });
  });

  app.get('/api/models', async (_req, res) => {
    systemDefaults = await readCodexConfigDefaults(configPath);
    const catalog = await readLocalModels(options.modelsCachePath || path.join(defaultCodexHome, 'models_cache.json'), systemDefaults);
    res.set('Cache-Control', 'no-store').json({ ...catalog, defaults: systemDefaults });
  });

  app.get('/api/proxy/status', (_req, res) => {
    res.json({ proxy: proxyStatus });
  });

  app.post('/api/proxy/tls-check', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('origin');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.get('host') || '') ||
        (origin && origin !== 'http://' + req.get('host')) ||
        req.get('X-Codex-Viewer') !== 'tls-check') return res.sendStatus(403);
    if (!proxyStatus.enabled) return res.status(503).json({ code: 'PROXY_OFFLINE' });
    if (activeTlsCheck) return res.status(409).json({ code: 'CHECK_BUSY' });
    const check = activeTlsCheck = new AbortController();
    res.once('close', () => check.abort());
    try {
      const result = await checkUpstreamTls({ proxy, configPath, lastUrl: lastUpstreamOrigin, signal: check.signal });
      if (!res.destroyed) res.json(result);
    } catch {
      if (!res.destroyed) res.status(500).json({ code: 'TLS_ERROR' });
    } finally {
      activeTlsCheck = null;
    }
  });

  app.get('/api/workspace/check', (req, res) => {
    const fallbackCwd = terminal.getStatus().cwd || path.resolve(String(options.workdir || process.cwd()));
    const cwd = selectWorkspaceCwd(req.query.cwd, fallbackCwd);
    res.json({
      workspace: inspectWorkspace(cwd)
    });
  });

  app.get('/api/workspace/tree', async (req, res) => {
    try {
      const fallbackCwd = terminal.getStatus().cwd || path.resolve(String(options.workdir || process.cwd()));
      const cwd = selectWorkspaceCwd(req.query.cwd, fallbackCwd);
      const workspace = inspectWorkspace(cwd);
      if (!workspace.exists || !workspace.isDirectory) {
        res.status(400).json({
          error: workspace.blocker || 'workspace directory is not available'
        });
        return;
      }

      const relative = normalizeWorkspaceRelative(req.query.relative);
      const maxEntriesRaw = Number.parseInt(String(req.query.max_entries || ''), 10);
      const maxEntries = Number.isFinite(maxEntriesRaw) && maxEntriesRaw > 0 ? Math.min(maxEntriesRaw, 1000) : 300;
      const tree = await listWorkspaceDirectory(workspace.cwd, relative, {
        maxEntries
      });
      res.json(tree);
    } catch (error) {
      res.status(400).json({
        error: error?.message || String(error || 'failed to list workspace tree')
      });
    }
  });

  app.post('/api/workspace/mirror', async (req, res) => {
    try {
      const fallbackCwd = terminal.getStatus().cwd || path.resolve(String(options.workdir || process.cwd()));
      const cwd = selectWorkspaceCwd(req.body?.cwd, fallbackCwd);
      const mirror = await mirrorWorkspace(cwd, {
        force: req.body?.force === true
      });

      res.json({
        mirror,
        workspace: mirror.workspace
      });
    } catch (error) {
      res.status(400).json({
        error: error?.message || String(error || 'failed to mirror workspace')
      });
    }
  });

  app.post('/api/attachments', async (req, res) => {
    try {
      const files = Array.isArray(req.body?.files) ? req.body.files : [];
      if (!files.length) {
        res.status(400).json({
          error: 'files are required'
        });
        return;
      }

      const attachments = await storeAttachments(files, {
        rootDir: attachmentRoot
      });

      res.json({
        attachments
      });
    } catch (error) {
      res.status(400).json({
        error: error?.message || String(error || 'failed to store attachments')
      });
    }
  });

  app.get('/api/events/:id', (req,res) => {
    const event = events.find(e=>e.id === req.params.id);
    res.set('Cache-Control','no-store');
    if (!event) return res.status(404).json({error:'Capture no longer retained'});
    res.json(event);
  });

  app.get('/api/snapshot', (_req, res) => {
    streamSnapshot(res,{
      version,
      native_session: nativeSession,
      capture: captureStatus(),
      runId: activeRunId,
      status: terminal.getStatus(),
      proxy: proxyStatus,
      defaults: systemDefaults,
      stats
    },events);
  });

  app.get('/api/status', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({
      version, runner,
      app_server: appServer.runtime(),
      native_session: nativeSession,
      capture: captureStatus(),
      runId: activeRunId,
      status: terminal.getStatus(),
      proxy: proxyStatus,
      defaults: systemDefaults,
      stats,
      eventCount: events.length
    });
  });

  // npm exec and local installs can hoist @xterm beside the viewer package.
  app.use('/vendor/xterm', express.static(path.dirname(require.resolve('@xterm/xterm/package.json'))));
  app.use('/vendor/xterm-addon-fit', express.static(path.dirname(require.resolve('@xterm/addon-fit/package.json'))));
  const markdownDir = path.dirname(require.resolve('markdown-it/package.json'));
  app.get('/vendor/markdown-it.mjs', (_req, res) => res.sendFile('dist/browser/markdown-it.esm.min.mjs', { root: markdownDir }));
  app.use('/vendor/tokenizer', express.static(path.join(path.dirname(require.resolve('gpt-tokenizer/package.json')), 'esm')));

  app.use(express.static(publicDir));

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }

    res.sendFile(path.join(publicDir, 'index.html'));
  });

  const server = http.createServer(app);
  server.once('close', () => appServer.close());

  const wss = new WebSocketServer({
    server, path: '/ws/terminal',
    // A different website must not be able to act on a pending approval.
    verifyClient({ origin, req }) {
      if (origin === undefined) return true;
      try {
        const url = new URL(origin);
        return ['http:', 'https:'].includes(url.protocol) && url.host === req.headers.host;
      } catch { return false; }
    }
  });

  wss.on('connection', (ws, req) => {
    sockets.add(ws);
    ws.on('error',()=>sockets.delete(ws));
    snapshot(ws, {
      type: 'snapshot',
      version, runner, approval: appServer.approval(), partialReply: appServer.active?.reply,
      native_session: nativeSession,
      capture: captureStatus(),
      runId: activeRunId,
      status: terminal.getStatus(),
      proxy: proxyStatus,
      defaults: systemDefaults,
      stats
    },events,new URL(req.url,'http://localhost').searchParams.get('delivery')==='compact');

    ws.on('message', (raw) => {
      const parsed = safeJsonParse(String(raw));
      if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
        sendOrdered(ws, { type: 'error', message: 'invalid message' });
        return;
      }

      const message = parsed.value;

      if (message.type === 'start') {
        const submissionId = typeof message.submission_id === 'string' ? message.submission_id : null;
        if (submissionId != null && (!submissionId.trim() || submissionId.length > 100)) {
          sendOrdered(ws, { type: 'error', code: 'INVALID_SUBMISSION', message: 'Invalid submission ID.' });
          return;
        }
        const previous = submissionId && events.findLast(event =>
          event.type === 'session.request' && event.payload?.submission_id === submissionId);
        if (previous || (submissionId && submissionId === activeSubmissionId)) {
          sendOrdered(ws, { type: 'error', code: 'DUPLICATE_SUBMISSION', runId: previous?.runId ?? activeRunId,
            message: 'This submission was already received. No new task was started.' });
          return;
        }
        if (terminal.getStatus().state === 'running') {
          sendOrdered(ws, { type: 'error', code: 'RUN_IN_PROGRESS', message: 'A task is already running. Wait for it to finish or stop it first.' });
          return;
        }
        let attemptRunId = null;
        try {
          validateNativeTask(message);
          assertReadableAttachments(message.attachments);
          const attachments = normalizeSessionAttachments(message.attachments);
          const explicitCommand = typeof message.command === 'string' ? message.command.trim() : '';
          const taskInput = typeof message.task === 'string' ? message.task.trim() : '';
          const isTaskRequest = Boolean(taskInput || (!explicitCommand && attachments.length) || (explicitCommand && isLikelyTaskText(explicitCommand)));
          const useApp = isTaskRequest && runner === 'app-server';
          const rawCommand = useApp ? shellArg(codexBin) + ' app-server' : buildStartCommand(message, codexBin);
          terminal = useApp ? appServer : shell;
          const runId = activeRunId + 1;
          resetTimeline(runId);
          activeSubmissionId = submissionId;
          attemptRunId = runId;
          const resolvedTask = isTaskRequest ? buildResolvedTaskPrompt(message) : null;
          const resolvedModel = resolveRequestedModel(message.model, systemDefaults.model);
          const route = routeCodexCommand(rawCommand, { proxy, enabled: proxyStatus.enabled, configPath, codexBin, runId: useApp ? 'app' : runId });
          const { command } = route;
          const closeStdin = !useApp && shouldCloseStdin(message, command);
          const extraEnv = buildProxyEnv(proxyStatus);
          const requestedCwd = message.cwd ? String(message.cwd) : undefined;
          nativeSession = isTaskRequest ? {
            run_id: runId,
            runner,
            submission_id:activeSubmissionId,
            thread_id: message.thread_id || null,
            cwd: path.resolve(requestedCwd || terminal.defaultCwd),
            mode: message.thread_id ? 'native-resume' : 'native-new'
          } : null;

          pushLocalEvent({
            category: 'request',
            type: 'session.request',
            summary: isTaskRequest
              ? `Run task: ${truncateText(taskInput || explicitCommand || attachments.map((file) => file.original_name).join(', '), 140)}`
              : `Start command: ${truncateText(command, 140)}`,
            payload: {
              mode: nativeSession?.mode || 'command',
              runner: isTaskRequest ? runner : 'terminal',
              submission_id:activeSubmissionId,
              thread_id: nativeSession?.thread_id || null,
              history_source: 'codex-native-session',
              task: isTaskRequest ? taskInput || explicitCommand || '' : null,
              resolved_task: resolvedTask,
              command,
              raw_command: rawCommand,
              cwd: requestedCwd || terminal.defaultCwd,
              requested_model: typeof message.model === 'string' ? message.model : null,
              model: resolvedModel || null,
              attachments,
              close_stdin: closeStdin,
              injected_base_urls: route.injected || null,
              capture_route: route.route,
              capture_issue: route.issue
            }
          });

          const status = terminal.start({
            runId, threadId: message.thread_id, task: resolvedTask, model: resolvedModel, route, attachments,
            command,
            cwd: requestedCwd,
            closeStdin,
            extraEnv
          });
          if (status.state !== 'running' || !status.pid) return;

          pushLocalEvent({
            type: 'session.started',
            summary: useApp ? `Codex app-server turn (pid ${status.pid})` : `Process started (pid ${status.pid})`,
            payload: {
              command: status?.command || command,
              cwd: status?.cwd || requestedCwd || null,
              pid: status?.pid || null,
              transport: status?.transport || null,
              shell: status?.shell || null,
              platform: status?.platform || null,
              started_at: status?.startedAt || null
            }
          });

          sendOrdered(ws,{
            type: 'started',
            native_session: nativeSession,
            capture: captureStatus(),
            runId: activeRunId,
            command,
            closeStdin,
            proxy: proxyStatus,
            defaults: systemDefaults,
            status,
            stats
          });
        } catch (error) {
          pushLocalEvent({
            // Validation can reject a submission before a run exists. Never
            // attribute that rejection to the previous successful conversation.
            runId: attemptRunId,
            category: 'error',
            type: 'session.start_failed',
            summary: String(error?.message || error || 'failed to start session'),
            payload: {
              message: String(error?.message || error || 'failed to start session')
            }
          });
          sendOrdered(ws, { type: 'error', message: error.message });
        }
        return;
      }

      if (['stop', 'input', 'resize', 'app.approval'].includes(message.type) &&
          ((message.runId != null && message.runId !== activeRunId) ||
           (message.submission_id != null && message.submission_id !== activeSubmissionId))) {
        sendOrdered(ws, { type: 'error', code: 'STALE_RUN', action: message.type,
          message: 'Task changed. The current task was not modified.' });
        return;
      }
      if (message.type === 'app.approval') {
        if (message.runId !== activeRunId || !appServer.decide(message.token, message.decision)) {
          sendOrdered(ws, { type: 'error', action: 'app.approval', message: 'This approval is no longer pending.' });
        }
        return;
      }
      if (message.type === 'input') {
        const data = typeof message.data === 'string' ? message.data : '';
        const ok = terminal === shell && shell.write(data);
        if (!ok) {
          sendOrdered(ws, { type: 'error', action: 'input', message: 'terminal not running' });
        }
        return;
      }

      if (message.type === 'resize') {
        if (terminal === shell) shell.resize(message.cols, message.rows);
        return;
      }

      if (message.type === 'stop') {
        const stopped = terminal.stop();
        if (stopped) pushLocalEvent({
          type: 'session.stopped',
          summary: 'Session stopped by user',
          payload: {
            stopped
          }
        });
        sendOrdered(ws, {
          type: 'stopped',
          stopped,
          runId: activeRunId,
          status: terminal.getStatus(),
          stats
        });
        return;
      }

      if (message.type === 'ping') {
        send(ws, { type: 'pong', at: Date.now() });
        return;
      }

      sendOrdered(ws, { type: 'error', message: `unknown message type: ${message.type}` });
    });

    ws.on('close', () => {
      sockets.delete(ws);
    });
  });

  await new Promise((resolve, reject) => {
    function handleError(error) {
      reject(error);
    }

    server.once('error', handleError);
    server.listen(port, host, () => {
      server.off('error', handleError);
      resolve();
    });
  });

  if (options.proxy !== false) {
    try {
      proxyStatus = {
        ...proxyStatus,
        ...(await proxy.start())
      };
    } catch (error) {
      const firstMessage = error?.message || String(error || 'failed to start proxy');
      if (firstMessage.includes('EADDRINUSE')) {
        try {
          proxy.port = 0;
          proxyStatus = {
            ...proxyStatus,
            ...(await proxy.start())
          };
          proxyStatus = {
            ...proxyStatus,
            warning: `Configured proxy port is occupied, auto-switched to ${proxyStatus.port}`
          };
        } catch (retryError) {
          proxyStatus = {
            enabled: false,
            error: retryError?.message || String(retryError || firstMessage)
          };
        }
      } else {
        proxyStatus = {
          enabled: false,
          error: firstMessage
        };
      }
    }
  }

  broadcast({ type: 'proxy.status', proxy: proxyStatus });

  return {
    server,
    stopRunner() {
      return terminal.stop();
    },
    closeSockets() {
      for (const socket of sockets) {
        try {
          socket.close();
        } catch {
          // ignore
        }
      }
      sockets.clear();
    },
    async stopProxy() {
      activeTlsCheck?.abort();
      await appServer.close();
      await proxy.stop();
    },
    async flushCapture() {
      checkpointCapture();
      return await captureStore?.flush();
    },
  };
}
