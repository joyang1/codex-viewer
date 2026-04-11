import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { buildCodexExecArgs } from './command.js';

function safeJsonParse(line) {
  try {
    return { ok: true, value: JSON.parse(line) };
  } catch {
    return { ok: false };
  }
}

export function parseRunnerLine(line, stream) {
  const parsed = safeJsonParse(line);

  if (parsed.ok && parsed.value && typeof parsed.value === 'object') {
    return {
      stream,
      kind: 'json',
      payload: parsed.value,
      raw: line,
      timestamp: new Date().toISOString()
    };
  }

  return {
    stream,
    kind: 'text',
    text: line,
    raw: line,
    timestamp: new Date().toISOString()
  };
}

export function startRunner(options = {}) {
  const codexBin = String(options.codexBin || 'codex');
  const cwd = path.resolve(String(options.cwd || process.cwd()));

  const args = buildCodexExecArgs({
    prompt: options.prompt,
    model: options.model,
    sandbox: options.sandbox,
    profile: options.profile,
    cd: options.cd,
    rawArgs: options.rawArgs,
    skipGitRepoCheck: options.skipGitRepoCheck
  });

  const status = {
    state: 'starting',
    pid: null,
    startedAt: new Date().toISOString(),
    exitedAt: null,
    exitCode: null,
    signal: null,
    error: null,
    lineCount: 0
  };

  const onLine = typeof options.onLine === 'function' ? options.onLine : () => {};
  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : () => {};

  const child = spawn(codexBin, args, {
    cwd,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  status.state = 'running';
  status.pid = child.pid || null;
  onStatus({ ...status });

  const stdoutRl = readline.createInterface({ input: child.stdout });
  stdoutRl.on('line', (line) => {
    status.lineCount += 1;
    onLine(parseRunnerLine(line, 'stdout'));
  });

  const stderrRl = readline.createInterface({ input: child.stderr });
  stderrRl.on('line', (line) => {
    status.lineCount += 1;
    onLine(parseRunnerLine(line, 'stderr'));
  });

  child.on('error', (error) => {
    status.state = 'failed';
    status.error = error.message;
    status.exitedAt = new Date().toISOString();
    onStatus({ ...status });
  });

  child.on('exit', (code, signal) => {
    status.exitCode = code;
    status.signal = signal;
    status.exitedAt = new Date().toISOString();
    status.state = code === 0 ? 'exited' : 'failed';
    onStatus({ ...status });
  });

  return {
    command: {
      bin: codexBin,
      args,
      cwd
    },
    getStatus() {
      return { ...status };
    },
    stop() {
      if (child.exitCode != null) {
        return false;
      }

      child.kill('SIGTERM');
      return true;
    }
  };
}
