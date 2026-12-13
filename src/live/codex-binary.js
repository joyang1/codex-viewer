import fs from 'node:fs';
import path from 'node:path';

function isExecutable(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveCodexBinary(explicit, { env = process.env, executable = isExecutable } = {}) {
  if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
  const runtime = env.CODEX_APP_RUNTIME_CLI_PATH;
  if (typeof runtime === 'string' && path.isAbsolute(runtime) && executable(runtime)) return runtime;
  return 'codex';
}
