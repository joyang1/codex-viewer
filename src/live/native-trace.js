import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createRolloutLocator } from './native-context.js';

// Only response items belonging to the selected thread through this turn.
// This is a local record, never a model.request or a replacement wire body.
export function selectNativeTrace(records, { thread, cwd, start, end, appTurnId }) {
  const meta = records[0];
  if (meta?.type !== 'session_meta' || meta.payload?.id !== thread) return null;
  const fromViewer = appTurnId && meta.payload.source === 'vscode' && meta.payload.originator === 'codex_viewer';
  if (meta.payload.source !== 'exec' && !fromViewer) return null;
  const starts = records.filter(row => row.type === 'event_msg' && row.payload?.type === 'task_started');
  const candidates = starts.filter(row => Date.parse(row.timestamp) >= start && Date.parse(row.timestamp) <= end);
  if (candidates.length !== 1) return null;
  const boundary = candidates[0];
  const turnId = boundary.payload.turn_id;
  if (!turnId || (appTurnId && appTurnId !== turnId)) return null;
  let items = [];
  let selected = false;
  let verified = false;
  let inputEnd = 0;
  let answer = '';
  for (const row of records) {
    const p = row.payload;
    if (row === boundary) selected = true;
    else if (selected && row.type === 'event_msg' && p?.type === 'task_started') break;
    if (selected && Date.parse(row.timestamp) > end) break;
    if (selected && row.type === 'turn_context') {
      if (p?.turn_id !== turnId || p.cwd !== cwd) return null;
      verified = true;
    }
    if (row.type === 'compacted' || (row.type === 'event_msg' && p?.type === 'thread_rolled_back')) {
      items = Array.isArray(p.replacement_history) ? [...p.replacement_history] : [];
      inputEnd = 0;
    }
    if (row.type === 'response_item' && p?.type) {
      items.push(p);
      // Stop before final reasoning / answer. Earlier actions and their
      // results stay ordered. No assumptions about hidden server input.
      if (selected && (p.role === 'user' || p.role === 'tool' || /_call_output$/.test(p.type) ||
          (inputEnd && ['configuration_update', 'additional_tools'].includes(p.type)))) inputEnd = items.length;
    }
    if (selected && row.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(p?.type)) {
      if (p.turn_id && p.turn_id !== turnId) return null;
      if (typeof p.last_agent_message === 'string') answer = p.last_agent_message;
      break;
    }
  }
  if (!verified || !inputEnd) return null;
  return { source: 'codex-rollout', items: items.slice(0, inputEnd), answer };
}

export function createNativeTraceReader(root) {
  const locate = createRolloutLocator(root);
  return async function read(events, runId, submission) {
    if (!Number.isSafeInteger(runId) || runId < 1 || !submission) return null;
    const run = events.filter(e => e.runId === runId);
    const starts = run.filter(e => e.type === 'session.request');
    const threads = run.filter(e => e.type === 'thread.started' && e.stream === 'stdout');
    const stop = run.find(e => e.stream === 'stdout' && ['turn.completed', 'turn.failed'].includes(e.type))
      || run.find(e => ['session.completed', 'session.failed', 'session.interrupted'].includes(e.type));
    if (starts.length !== 1 || threads.length !== 1 || !stop) return null;
    const request = starts[0].payload;
    const thread = threads[0].payload?.thread_id;
    let appTurnId;
    if (request.runner === 'app-server') {
      const turns = run.filter(e => e.type === 'turn.started' && e.stream === 'stdout' &&
        e.payload?.source === 'app-server' && e.payload.thread_id === thread);
      if (turns.length !== 1 || !turns[0].payload.turn_id) return null;
      appTurnId = turns[0].payload.turn_id;
    }
    if (request.submission_id !== submission || !['native-new', 'native-resume'].includes(request.mode) ||
        (request.thread_id && request.thread_id !== thread) || !request.cwd) return null;
    if (run.some(e => e.type === 'model.request' && e.payload?.request_body && e.payload.request_body.generate !== false &&
      e.payload.request_phase !== 'setup' && e.payload.phase !== 'setup')) return null;
    const file = await locate(thread);
    if (!file) return null;
    let handle;
    try {
      const realRoot = await fs.realpath(root);
      if (await fs.realpath(file) !== path.join(realRoot, path.relative(root, file))) return null;
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return null;
      const bytes = Buffer.alloc(stat.size);
      const { bytesRead } = await handle.read(bytes, 0, stat.size, 0);
      const records = bytes.subarray(0, bytesRead).toString('utf8').split('\n').slice(0, -1).filter(Boolean).map(JSON.parse);
      return selectNativeTrace(records, { thread, cwd: request.cwd, appTurnId,
        start: Date.parse(starts[0].timestamp), end: Date.parse(stop.timestamp) });
    } catch {
      return null;
    } finally {
      await handle?.close();
    }
  };
}
