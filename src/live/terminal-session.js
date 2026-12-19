import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pty from 'node-pty';
import { stripVTControlCharacters } from 'node:util';

const CODEX_SUBCOMMANDS = new Set([
  'exec',
  'review',
  'login',
  'logout',
  'mcp',
  'mcp-server',
  'app-server',
  'app',
  'completion'
]);

const OPTIONS_WITH_VALUE = new Set([
  '-c',
  '--config',
  '-m',
  '--model',
  '-p',
  '--profile',
  '-s',
  '--sandbox',
  '-a',
  '--ask-for-approval',
  '-C',
  '--cd',
  '-i',
  '--image',
  '--remote',
  '--remote-auth-token-env',
  '--add-dir',
  '--enable',
  '--disable'
]);

const NON_ASCII_PATH_RE = /[^\x00-\x7F]/;
const ALIAS_ROOT = path.join(os.tmpdir(), 'codex-viewer-workspaces');
const MIRROR_ROOT = path.join(os.tmpdir(), 'codex-viewer-mirrors');
const NON_ASCII_TEXT_RE = /[^\x00-\x7F]+/g;

function stripQuotes(token) {
  const value = String(token || '');
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
}

function tokenizeShellLike(command) {
  const input = String(command || '').trim();
  if (!input) {
    return [];
  }

  const parts = input.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
  return parts.map(stripQuotes);
}

function isCodexBinaryToken(token, codexBin) {
  const lhs = path.basename(String(token || ''));
  const rhs = path.basename(String(codexBin || 'codex'));
  return lhs === rhs || lhs === 'codex';
}

export function needsInteractiveCodexTty(command, codexBin = 'codex') {
  const tokens = tokenizeShellLike(command);
  if (tokens.length === 0) {
    return false;
  }

  if (!isCodexBinaryToken(tokens[0], codexBin)) {
    return false;
  }

  const tail = tokens.slice(1);
  if (tail.length === 0) {
    return true;
  }

  if (tail.includes('--help') || tail.includes('-h') || tail.includes('--version') || tail.includes('-V')) {
    return false;
  }

  for (let i = 0; i < tail.length; i += 1) {
    const token = tail[i];

    if (OPTIONS_WITH_VALUE.has(token)) {
      i += 1;
      continue;
    }

    if (token.startsWith('-')) {
      continue;
    }

    if (CODEX_SUBCOMMANDS.has(token)) {
      return false;
    }

    return true;
  }

  return true;
}

export function buildInteractiveCommand({ command, codexBin }) {
  const raw = String(command || '').trim();
  if (!raw || raw === 'codex') {
    return String(codexBin || 'codex').trim() || 'codex';
  }

  return raw;
}

function buildSpawnSpec({ command, cwd }) {
  const shell = process.env.SHELL || '/bin/zsh';
  const normalizedCwd = path.resolve(String(cwd || process.cwd()));

  return {
    file: shell,
    args: ['-lc', command],
    cwd: normalizedCwd
  };
}

function pathNeedsAsciiAlias(cwd) {
  return NON_ASCII_PATH_RE.test(String(cwd || ''));
}

function sanitizeMirrorSegment(value) {
  const normalized = String(value || '')
    .normalize('NFKD')
    .replace(NON_ASCII_TEXT_RE, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized || 'workspace';
}

function safeStatSync(targetPath) {
  try {
    return fs.statSync(targetPath);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function pathIsInside(parentPath, targetPath) {
  const parent = path.resolve(parentPath);
  const target = path.resolve(targetPath);
  return target === parent || target.startsWith(`${parent}${path.sep}`);
}

export function detectCodexDesktopWorkspaceBlocker(cwd) {
  const targetCwd = path.resolve(String(cwd || process.cwd()));
  if (!pathNeedsAsciiAlias(targetCwd)) {
    return null;
  }

  return (
    `Codex CLI cannot run from a non-ASCII workspace path in this environment. Current path: ${targetCwd}. ` +
    'Its `x-codex-turn-metadata` header includes the workspace path, and non-ASCII paths break requests before they reach the local proxy. ' +
    'Move or copy the project to an ASCII-only path such as `/tmp/codex-viewer`, then start `codex-viewer` from there.'
  );
}

export function buildMirrorWorkspacePath(cwd, root = MIRROR_ROOT) {
  const targetCwd = path.resolve(String(cwd || process.cwd()));
  const basename = sanitizeMirrorSegment(path.basename(targetCwd));
  const hash = createHash('sha1').update(targetCwd).digest('hex').slice(0, 10);
  return path.join(path.resolve(String(root || MIRROR_ROOT)), `${basename}-${hash}`);
}

export function inspectWorkspace(cwd, { defaultCwd = process.cwd(), mirrorRoot = MIRROR_ROOT } = {}) {
  const requestedCwd = String(cwd || defaultCwd || process.cwd());
  const targetCwd = path.resolve(requestedCwd);
  const stat = safeStatSync(targetCwd);
  const exists = Boolean(stat);
  const isDirectory = Boolean(stat?.isDirectory());
  const asciiOnly = !pathNeedsAsciiAlias(targetCwd);

  let blocker = null;
  let reason = 'ready';

  if (!exists) {
    blocker = `Workspace path does not exist: ${targetCwd}`;
    reason = 'missing';
  } else if (!isDirectory) {
    blocker = `Workspace path is not a directory: ${targetCwd}`;
    reason = 'not-directory';
  } else {
    blocker = detectCodexDesktopWorkspaceBlocker(targetCwd);
    if (blocker) {
      reason = 'non-ascii';
    }
  }

  return {
    requestedCwd,
    cwd: targetCwd,
    exists,
    isDirectory,
    asciiOnly,
    ok: !blocker,
    blocker,
    reason,
    mirrorPath: buildMirrorWorkspacePath(targetCwd, mirrorRoot),
    mirrorRoot: path.resolve(String(mirrorRoot || MIRROR_ROOT)),
    mirrorRecommended: exists && isDirectory && !asciiOnly
  };
}

function buildWorkspaceAliasPath(targetCwd) {
  const hash = createHash('sha1').update(targetCwd).digest('hex').slice(0, 12);
  return path.join(ALIAS_ROOT, `ws-${hash}`);
}

export function ensureAsciiWorkspacePath(cwd) {
  const targetCwd = path.resolve(String(cwd || process.cwd()));
  if (!pathNeedsAsciiAlias(targetCwd)) {
    return {
      cwd: targetCwd,
      effectiveCwd: targetCwd,
      aliased: false,
      aliasPath: null
    };
  }

  fs.mkdirSync(ALIAS_ROOT, { recursive: true });

  const aliasPath = buildWorkspaceAliasPath(targetCwd);
  try {
    const existing = fs.readlinkSync(aliasPath);
    if (path.resolve(path.dirname(aliasPath), existing) === targetCwd || existing === targetCwd) {
      return {
        cwd: targetCwd,
        effectiveCwd: aliasPath,
        aliased: true,
        aliasPath
      };
    }
  } catch {
    // Create a fresh alias below when missing or unreadable.
  }

  try {
    fs.symlinkSync(targetCwd, aliasPath, 'dir');
  } catch (error) {
    if (error?.code !== 'EEXIST') {
      throw error;
    }
  }

  return {
    cwd: targetCwd,
    effectiveCwd: aliasPath,
    aliased: true,
    aliasPath
  };
}

export async function mirrorWorkspace(cwd, { root = MIRROR_ROOT, force = false } = {}) {
  const workspace = inspectWorkspace(cwd, { mirrorRoot: root });
  if (!workspace.exists) {
    throw new Error(workspace.blocker);
  }
  if (!workspace.isDirectory) {
    throw new Error(workspace.blocker);
  }

  const destination = workspace.mirrorPath;
  if (pathIsInside(workspace.cwd, destination)) {
    throw new Error(`Refusing to mirror into a nested path: ${destination}`);
  }

  await fs.promises.mkdir(path.dirname(destination), { recursive: true });

  const existing = await fs.promises
    .stat(destination)
    .then((stat) => stat)
    .catch((error) => {
      if (error?.code === 'ENOENT') {
        return null;
      }
      throw error;
    });

  if (existing && force) {
    await fs.promises.rm(destination, { recursive: true, force: true });
  }

  if (existing && !existing.isDirectory()) {
    throw new Error(`Mirror destination exists and is not a directory: ${destination}`);
  }

  let created = false;
  let reused = false;

  if (!existing || force) {
    await fs.promises.cp(workspace.cwd, destination, {
      recursive: true,
      force: true,
      errorOnExist: false,
      preserveTimestamps: true,
      verbatimSymlinks: true
    });
    created = true;
  } else {
    reused = true;
  }

  const markerPath = path.join(destination, '.codex-viewer.mirror.json');
  const marker = {
    source: workspace.cwd,
    destination,
    createdAt: new Date().toISOString(),
    createdBy: 'codex-viewer'
  };
  await fs.promises.writeFile(markerPath, JSON.stringify(marker, null, 2));

  return {
    source: workspace.cwd,
    path: destination,
    created,
    reused,
    markerPath,
    workspace: inspectWorkspace(destination, { mirrorRoot: root })
  };
}

export class TerminalSession {
  constructor({ codexBin = 'codex', defaultCwd = process.cwd(), onOutput = () => {}, onStatus = () => {}, stopGraceMs = 3000 } = {}) {
    this.codexBin = String(codexBin || 'codex');
    this.defaultCwd = path.resolve(String(defaultCwd || process.cwd()));
    this.onOutput = onOutput;
    this.onStatus = onStatus;
    this.stopGraceMs = stopGraceMs;
    this.stopTimer = null;

    this.ptyProcess = null;
    this.pipeProcess = null;
    this.transport = null;
    this.currentRun = 0;
    this.command = null;
    this.outputTail = { stdout: '', stderr: '' };
    this.cwd = this.defaultCwd;
    this.effectiveCwd = this.defaultCwd;
    this.workspaceAliasPath = null;
    this.status = {
      state: 'idle',
      pid: null,
      cols: 120,
      rows: 30,
      startedAt: null,
      exitedAt: null,
      exitCode: null,
      signal: null,
      error: null
    };
  }

  getStatus() {
    return {
      codexBin: this.codexBin,
      ...this.status,
      command: this.command,
      cwd: this.cwd,
      effectiveCwd: this.effectiveCwd,
      workspaceAliasPath: this.workspaceAliasPath,
      transport: this.transport,
      shell: process.env.SHELL || '/bin/zsh',
      platform: os.platform()
    };
  }

  emitStatus() {
    this.onStatus(this.getStatus());
  }

  emitOutput(data, stream = 'stdout') {
    if (Object.hasOwn(this.outputTail, stream)) this.outputTail[stream] = (this.outputTail[stream] + data).slice(-8192);
    this.onOutput({
      stream,
      data,
      timestamp: new Date().toISOString()
    });
  }

  canApplyRun(runId) {
    return runId === this.currentRun;
  }

  finishRun(runId, { exitCode = null, signal = null } = {}) {
    if (!this.canApplyRun(runId) || this.status.exitedAt) {
      return;
    }
    clearTimeout(this.stopTimer);
    this.stopTimer = null;

    const graceful =
      exitCode === 0 ||
      exitCode === 130 ||
      signal === 2 ||
      signal === 15 ||
      signal === 'SIGINT' ||
      signal === 'SIGTERM';

    this.status.state = this.status.stopRequested || (graceful && !this.status.error) ? 'exited' : 'failed';
    this.status.outcome = this.status.stopRequested ? 'stopped' : this.status.state === 'failed'
      ? 'failed' : exitCode === 0 && !signal ? 'completed' : 'interrupted';
    this.status.exitCode = exitCode;
    this.status.signal = signal;
    this.status.exitedAt = new Date().toISOString();
    if (!this.status.stopRequested && !graceful && !this.status.error) {
      const plain = value => stripVTControlCharacters(value).split(/\r?\n/).filter(line => line.trim() && !line.trimStart().startsWith('{')).join('\n').trim();
      this.status.error = (plain(this.outputTail.stderr) || plain(this.outputTail.stdout)).slice(-4096)
        || `Process exited with code ${exitCode ?? 'unknown'}${signal ? ` (${signal})` : ''}.`;
    }
    this.transport = null;
    this.emitStatus();
  }

  attachPty(runId, spec, extraEnv = {}) {
    const proc = pty.spawn(spec.file, spec.args, {
      name: process.env.TERM || 'xterm-256color',
      cols: this.status.cols,
      rows: this.status.rows,
      cwd: spec.cwd,
      env: {
        ...process.env,
        ...extraEnv,
        TERM: process.env.TERM || 'xterm-256color'
      }
    });

    this.transport = 'pty';
    this.ptyProcess = proc;
    this.pipeProcess = null;
    this.status.pid = proc.pid || null;
    this.emitStatus();

    proc.onData((chunk) => {
      if (!this.canApplyRun(runId)) {
        return;
      }
      this.emitOutput(chunk, 'stdout');
    });

    proc.onExit(({ exitCode, signal }) => {
      if (!this.canApplyRun(runId)) {
        return;
      }
      this.ptyProcess = null;
      this.finishRun(runId, { exitCode, signal: signal ?? null });
    });
  }

  attachPipe(runId, spec, extraEnv = {}) {
    const proc = spawn(spec.file, spec.args, {
      cwd: spec.cwd,
      env: {
        ...process.env,
        ...extraEnv,
        TERM: process.env.TERM || 'xterm-256color'
      },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    this.transport = 'pipe';
    this.pipeProcess = proc;
    this.ptyProcess = null;
    this.status.pid = proc.pid || null;
    if (proc.pid) this.emitStatus();

    for (const stream of ['stdout', 'stderr']) {
      // Preserve a split UTF-8 code point between pipe reads.
      proc[stream].setEncoding('utf8').on('data', (chunk) => {
        if (this.canApplyRun(runId)) this.emitOutput(chunk, stream);
      });
    }
    proc.stdin.on('error', (error) => {
      if (this.canApplyRun(runId) && !this.status.exitedAt && error.code !== 'EPIPE') {
        this.emitOutput(error.message, 'system');
      }
    });

    proc.on('error', (error) => {
      if (!this.canApplyRun(runId)) {
        return;
      }
      // Failed spawns also emit close. Finalize only there, after draining stdio.
      if (!proc.pid) this.status.error = error.message;
      else this.emitOutput(error.message, 'system');
    });

    // close follows stdout/stderr drain; exit can fire before the final error text.
    proc.on('close', (exitCode, signal) => {
      if (!this.canApplyRun(runId)) {
        return;
      }
      this.pipeProcess = null;
      this.finishRun(runId, { exitCode, signal });
    });
  }

  start({ command = 'codex', cwd = this.defaultCwd, closeStdin = false, extraEnv = {} } = {}) {
    if (this.ptyProcess || this.pipeProcess) throw new Error('A task is already running.');
    this.currentRun += 1;
    this.outputTail = { stdout: '', stderr: '' };
    const runId = this.currentRun;

    const interactiveCommand = buildInteractiveCommand({ command, codexBin: this.codexBin });
    const blocker =
      isCodexBinaryToken(tokenizeShellLike(interactiveCommand)[0], this.codexBin) &&
      detectCodexDesktopWorkspaceBlocker(cwd);
    if (blocker) {
      this.command = interactiveCommand;
      this.cwd = path.resolve(String(cwd || this.defaultCwd));
      this.effectiveCwd = this.cwd;
      this.workspaceAliasPath = null;
      this.status = {
        state: 'failed',
        outcome: 'failed',
        pid: null,
        cols: 120,
        rows: 30,
        startedAt: new Date().toISOString(),
        exitedAt: new Date().toISOString(),
        exitCode: null,
        signal: null,
        error: blocker
      };
      this.emitStatus();
      this.emitOutput(`\r\n[codex-viewer] ${blocker}\r\n`, 'system');
      return this.getStatus();
    }

    const workspace = ensureAsciiWorkspacePath(cwd);
    const spec = buildSpawnSpec({ command: interactiveCommand, cwd: workspace.effectiveCwd });

    this.command = interactiveCommand;
    this.cwd = workspace.cwd;
    this.effectiveCwd = spec.cwd;
    this.workspaceAliasPath = workspace.aliasPath;
    this.status = {
      state: 'running',
      pid: null,
      cols: 120,
      rows: 30,
      startedAt: new Date().toISOString(),
      exitedAt: null,
      exitCode: null,
      signal: null,
      error: null
    };

    let started = false;
    let fallbackToPipe = false;
    let ptyError = null;
    try {
      this.attachPty(runId, spec, extraEnv);
      started = true;
    } catch (error) {
      fallbackToPipe = true;
      ptyError = error;
    }

    if (!started) {
      if (needsInteractiveCodexTty(interactiveCommand, this.codexBin)) {
        const detail =
          'Interactive codex command requires a TTY. PTY is unavailable in this environment. Use `codex exec "your task"` instead.';
        this.status.state = 'failed';
        this.status.outcome = 'failed';
        this.status.error = detail;
        this.status.exitedAt = new Date().toISOString();
        this.emitStatus();
        this.emitOutput(`\r\n[codex-viewer] ${detail}\r\n`, 'system');
        return this.getStatus();
      }

      try {
        this.attachPipe(runId, spec, extraEnv);
        // Node reports ENOENT asynchronously. Wait for error/close instead of
        // acknowledging a process that was never created.
        if (!this.status.pid) return this.getStatus();
        started = true;
        if (closeStdin && this.pipeProcess && this.pipeProcess.stdin && !this.pipeProcess.stdin.destroyed) {
          this.pipeProcess.stdin.end();
        }
      } catch (error) {
        this.status.state = 'failed';
        this.status.outcome = 'failed';
        this.status.error = `${ptyError ? `${ptyError.message}; ` : ''}${error.message}`;
        this.status.exitedAt = new Date().toISOString();
        this.emitStatus();
      }
    }

    if (started) {
      this.emitOutput(`\r\n[codex-viewer] started: ${interactiveCommand}\r\n`, 'system');
      if (fallbackToPipe) {
        this.emitOutput(
          '\r\n[codex-viewer] warning: PTY unavailable, using pipe mode (some interactive TUI effects may differ)\r\n',
          'system'
        );
      }
    } else {
      this.emitOutput(`\r\n[codex-viewer] failed to start: ${interactiveCommand}\r\n`, 'system');
    }
    return this.getStatus();
  }

  write(data) {
    if (this.stopTimer || this.status.exitedAt) return false;
    if (this.ptyProcess) {
      this.ptyProcess.write(data);
      return true;
    }

    if (!this.pipeProcess?.stdin?.writable) {
      return false;
    }

    this.pipeProcess.stdin.write(data);
    return true;
  }

  resize(cols, rows) {
    const c = Number.parseInt(cols, 10);
    const r = Number.parseInt(rows, 10);
    if (!Number.isFinite(c) || !Number.isFinite(r) || c <= 0 || r <= 0) {
      return false;
    }

    this.status.cols = c;
    this.status.rows = r;

    if (this.ptyProcess) {
      this.ptyProcess.resize(c, r);
      return true;
    }

    if (this.pipeProcess) {
      return true;
    }

    return false;
  }

  stop({ internal = false } = {}) {
    const proc = this.ptyProcess || this.pipeProcess;
    if (!proc || this.stopTimer || this.status.exitedAt) return false;
    const runId = this.currentRun;
    if (!internal) this.status.stopRequested = true;
    // Retain the handle until exit; never signal a later run or a reused PID.
    this.stopTimer = setTimeout(() => {
      if (!this.canApplyRun(runId) || proc !== (this.ptyProcess || this.pipeProcess)) return;
      if (proc.exitCode != null || proc.signalCode != null) return;
      try { proc.kill('SIGKILL'); } catch { /* already exited */ }
    }, this.stopGraceMs);
    this.stopTimer.unref();
    try {
      proc.kill('SIGTERM');
    } catch {
      // The bounded fallback above still applies while the child is alive.
    }

    return true;
  }
}

export { buildSpawnSpec };
