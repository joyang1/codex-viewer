import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { safeJsonParse } from '../core/utils.js';
import { buildCodexExecArgs } from './command.js';

function makeStructuredRecord({ stream, lineNumber, line }) {
  const timestamp = new Date().toISOString();
  const parsed = safeJsonParse(line);

  if (parsed.ok && parsed.value && typeof parsed.value === 'object') {
    return {
      payload: {
        ...parsed.value,
        observed_at: timestamp
      },
      __source: {
        file: `live:${stream}`,
        line: lineNumber
      }
    };
  }

  return {
    payload: {
      type: stream === 'stderr' ? 'process.stderr' : 'process.stdout',
      timestamp,
      message: line,
      stream
    },
    __source: {
      file: `live:${stream}`,
      line: lineNumber
    }
  };
}

export function startLiveRunner(options = {}) {
  const codexBin = String(options.codexBin || 'codex');
  const cwd = path.resolve(options.cwd || process.cwd());
  const args = buildCodexExecArgs({
    model: options.model,
    sandbox: options.sandbox,
    profile: options.profile,
    cd: options.cd,
    prompt: options.prompt,
    rawArgs: options.rawArgs
  });

  const status = {
    state: 'starting',
    pid: null,
    startedAt: new Date().toISOString(),
    exitedAt: null,
    exitCode: null,
    signal: null,
    error: null,
    eventCount: 0
  };

  const child = spawn(codexBin, args, {
    cwd,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  status.pid = child.pid || null;
  status.state = 'running';

  const onRecord = typeof options.onRecord === 'function' ? options.onRecord : () => {};
  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : () => {};

  let stdoutLine = 0;
  let stderrLine = 0;

  const stdoutReader = readline.createInterface({ input: child.stdout });
  stdoutReader.on('line', (line) => {
    stdoutLine += 1;
    const record = makeStructuredRecord({ stream: 'stdout', lineNumber: stdoutLine, line });
    status.eventCount += 1;
    onRecord(record);
  });

  const stderrReader = readline.createInterface({ input: child.stderr });
  stderrReader.on('line', (line) => {
    stderrLine += 1;
    const record = makeStructuredRecord({ stream: 'stderr', lineNumber: stderrLine, line });
    status.eventCount += 1;
    onRecord(record);
  });

  child.on('error', (error) => {
    status.state = 'failed';
    status.error = error.message;
    status.exitedAt = new Date().toISOString();
    onStatus({ ...status });
  });

  child.on('exit', (code, signal) => {
    status.state = code === 0 ? 'exited' : 'failed';
    status.exitCode = code;
    status.signal = signal;
    status.exitedAt = new Date().toISOString();
    onStatus({ ...status });
  });

  onStatus({ ...status });

  function stop() {
    if (child.exitCode == null) {
      child.kill('SIGTERM');
      return true;
    }
    return false;
  }

  return {
    command: {
      bin: codexBin,
      args,
      cwd
    },
    getStatus() {
      return { ...status };
    },
    stop
  };
}
