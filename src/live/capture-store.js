import fs from 'node:fs/promises';
import path from 'node:path';
import { constants } from 'node:fs';
import { setImmediate as yieldIO } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';

function captureIds(value) {
  if (!value || !Array.isArray(value.events)) throw new Error('Invalid capture archive: events must be an array');
  const ids = new Set();
  for (const event of value.events) {
    if (!event || typeof event.id !== 'string' || typeof event.type !== 'string' || ids.has(event.id)) {
      throw new Error('Invalid capture archive: missing or duplicate event identifiers');
    }
    ids.add(event.id);
  }
  return ids;
}

export function validateCaptureSnapshot(value) {
  captureIds(value);
  return value;
}

// Each journal row is one committed transition from the previous retained ID set.
// The base generation prevents replaying a stale tail after atomic compaction.
async function replay(file, initial) {
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDWR | constants.O_NOFOLLOW);
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('Invalid capture journal');
    if (!initial && stat.size) throw new Error('Capture journal exists without its base archive');
    if (!initial?.generation) return 0;
    const events = new Map(initial.events.map((e) => [e.id, e]));
    let size = 0;
    const text = await handle.readFile('utf8');
    for (const line of text.split('\n').slice(0, -1)) {
      const row = JSON.parse(line);
      if (typeof row?.generation !== 'string' || !row.generation) throw new Error('Invalid capture journal generation');
      if (row.generation !== initial.generation) continue;
      validateCaptureSnapshot(row);
      if (!Array.isArray(row.removed) || !row.meta || typeof row.meta !== 'object' || Array.isArray(row.meta)) {
        throw new Error('Invalid capture journal transition');
      }
      for (const id of row.removed) {
        if (!events.delete(id)) throw new Error('Invalid capture journal removal');
      }
      for (const event of row.events) {
        if (events.has(event.id)) throw new Error('Duplicate capture journal event');
        events.set(event.id, event);
      }
      // Metadata from a restored snapshot must not switch the replay generation.
      for (const [key, value] of Object.entries(row.meta)) {
        if (!['generation', 'format', 'events', '__proto__'].includes(key)) initial[key] = value;
      }
      size++;
    }
    const end = text.lastIndexOf('\n') + 1;
    if (end !== text.length) await handle.truncate(Buffer.byteLength(text.slice(0, end)));
    initial.events = [...events.values()];
    return size;
  } finally {
    await handle.close();
  }
}

async function writeEvents(file, meta, events, append) {
  const handle = await fs.open(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | (append ? constants.O_APPEND : constants.O_EXCL),
    0o600
  );
  const start = (await handle.stat()).size;
  try {
    let buf = JSON.stringify(meta).slice(0, -1) + ',"events":[';
    for (const [i, event] of events.entries()) {
      buf += (i ? ',' : '') + JSON.stringify(event);
      if (buf.length >= 128 * 1024) {
        await handle.writeFile(buf);
        buf = '';
        await yieldIO();
      }
    }
    await handle.writeFile(buf + ']}\n');
  } catch (error) {
    await handle.truncate(start);
    throw error;
  } finally {
    await handle.close();
  }
}

export async function openCaptureStore(
  file,
  { delay = 1000, compactAfter = 128, journalLimit = 32 * 1024 * 1024 } = {}
) {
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
  const journal = file + '.journal';
  let batches = await replay(journal, initial);
  let generation = initial?.generation;
  let known = new Set(initial?.events.map((e) => e.id));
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
          const { events, ...meta } = snapshot();
          const retained = events.slice();
          const ids = captureIds({ events: retained });
          const journalSize = await fs.lstat(journal).then(
            (s) => s.size,
            (e) => {
              if (e.code === 'ENOENT') return 0;
              throw e;
            }
          );
          if (!generation || (batches && !journalSize) || batches >= compactAfter || journalSize >= journalLimit) {
            const next = randomUUID();
            await writeEvents(
              temporary,
              { ...meta, format: 'codex-viewer.capture.v1', generation: next },
              retained,
              false
            );
            await fs.rename(temporary, file);
            generation = next;
            batches = 0;
            known = ids;
            await fs.unlink(journal).catch((err) => {
              if (err.code !== 'ENOENT') throw err;
            });
          } else {
            const removed = [...known].filter((id) => !ids.has(id));
            const added = retained.filter((e) => !known.has(e.id));
            await writeEvents(journal, { generation, removed, meta }, added, true);
            batches++;
            known = ids;
          }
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
      if (!timer) {
        timer = setTimeout(() => {
          void flush();
        }, delay);
        timer.unref();
      }
    },
    flush,
    status: () => ({ enabled: true, journal_batches: batches, saved_at: savedAt, error })
  };
}
