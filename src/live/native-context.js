import fs from 'node:fs/promises';
import path from 'node:path';

export const nativeThreadIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const finite = (value) => Number.isFinite(value) && value >= 0 ? value : null;

export function extractContextMetadata(lines, threadId, expectedTurn) {
  let latest = null;
  let model = null;
  let turnId;
  for (const line of lines) {
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (record.type === 'turn_context' || (record.type === 'event_msg' && record.payload?.type === 'task_started')) {
      turnId = record.payload?.turn_id;
      if (typeof record.payload?.model === 'string') model = record.payload.model;
    }
    if (record.type !== 'event_msg' || record.payload?.type !== 'token_count') continue;
    if (expectedTurn && turnId !== expectedTurn) continue;
    const info = record.payload.info;
    if (finite(info?.last_token_usage?.total_tokens) == null) continue;
    latest = {
      thread_id: threadId,
      model,
      used_tokens: info.last_token_usage.total_tokens,
      context_window: finite(info.model_context_window) || null,
      input_tokens: finite(info.last_token_usage.input_tokens),
      output_tokens: finite(info.last_token_usage.output_tokens),
      cached_input_tokens: finite(info.last_token_usage.cached_input_tokens),
      source_timestamp: record.timestamp || null,
      source: 'codex-rollout:last_token_usage',
    };
  }
  return latest;
}

export function createRolloutLocator(sessionsRoot, paths = new Map()) {
  return async function locate(threadId) {
    if (!nativeThreadIdPattern.test(threadId || '')) return null;
    if (paths.has(threadId)) return paths.get(threadId);
    const pending = [sessionsRoot];
    let count = 0;
    while (pending.length && count < 30000) {
      const directory = pending.pop();
      const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (++count > 30000) break;
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) pending.push(file);
        else if (entry.isFile() && entry.name.endsWith(`-${threadId}.jsonl`)) { paths.set(threadId, file); return file; }
      }
    }
    return null;
  };
}

export function createNativeContextReader(sessionsRoot) {
  const paths = new Map();
  const locate = createRolloutLocator(sessionsRoot, paths);
  return async (threadId, expectedTurn) => {
    if (!nativeThreadIdPattern.test(threadId || '')) return null;
    const file = await locate(threadId);
    if (!file) return null;
    let handle;
    try {
      handle = await fs.open(file, 'r');
      const stat = await handle.stat();
      const header = Buffer.alloc(Math.min(stat.size, 256 * 1024));
      const first = await handle.read(header, 0, header.length, 0);
      const meta = JSON.parse(header.subarray(0, first.bytesRead).toString('utf8').split('\n')[0]);
      if (meta.type !== 'session_meta' || meta.payload?.id !== threadId) return null;
      // Read only a bounded tail, never return conversation text or rewrite the rollout.
      const size = Math.min(stat.size, 2 * 1024 * 1024);
      const tail = Buffer.alloc(size);
      const { bytesRead } = await handle.read(tail, 0, size, stat.size - size);
      const lines = tail.subarray(0, bytesRead).toString('utf8').split('\n');
      if (stat.size > size) lines.shift();
      lines.pop(); // An unterminated line may still be in flight.
      const metadata = extractContextMetadata(lines, threadId, expectedTurn);
      return metadata ? { ...metadata, source_file: path.relative(sessionsRoot, file) } : null;
    } catch { paths.delete(threadId); return null; }
    finally { await handle?.close(); }
  };
}
