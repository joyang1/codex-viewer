import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function validateCaptureSnapshot(value) {
  if (!value || !Array.isArray(value.events)) throw new Error('Invalid capture archive: events must be an array');
  const ids = new Set();
  for (const event of value.events) {
    if (!event || typeof event.id !== 'string' || typeof event.type !== 'string' || ids.has(event.id)) {
      throw new Error('Invalid capture archive: missing or duplicate event identifiers');
    }
    ids.add(event.id);
  }
  return value;
}

export async function openCaptureStore(file, { delay = 1000 } = {}) {
  if (!file) return null;
  file = path.resolve(file);
  const directory = path.dirname(file);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const dir = await fs.lstat(directory);
  if (!dir.isDirectory() || dir.isSymbolicLink()) throw new Error('Capture archive directory must not be a symlink');
  let initial = null;
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Capture archive must be a regular file');
    initial = validateCaptureSnapshot(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let timer;
  let pending = null;
  let writing = Promise.resolve();
  let error = null;
  let savedAt = null;
  async function flush() {
    clearTimeout(timer);
    timer = null;
    const snapshot = pending;
    pending = null;
    if (snapshot) {
      writing = writing.then(async () => {
        const temporary = `${file}.${randomUUID()}.tmp`;
        try {
          // Serialize only when the previous write is finished, not into a queue
          // of large strings. An oversized snapshot must not crash the proxy.
          const bytes = JSON.stringify({ format: 'codex-viewer.capture.v1', ...snapshot() });
          await fs.writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
          await fs.rename(temporary, file);
          savedAt = new Date().toISOString();
          error = null;
        } catch (cause) {
          error = cause.message;
          await fs.rm(temporary, { force: true }).catch(() => {});
        }
      });
    }
    await writing;
    return !error;
  }
  return {
    initial,
    schedule(snapshot) {
      pending = snapshot;
      // Throttle rather than debounce: sustained traffic still checkpoints.
      if (!timer) { timer = setTimeout(() => { void flush(); }, delay); timer.unref(); }
    },
    flush,
    status: () => ({ enabled: true, saved_at: savedAt, error }),
  };
}
