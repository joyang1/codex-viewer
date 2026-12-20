import { isSetup } from './context-selection.js';

// Protocol reference: Codex rust-v0.169.1 client.rs::get_incremental_items/map_response_events.
// This is captured evidence, not a reconstruction of hidden server state.
const list = (value) => Array.isArray(value) ? value : value == null ? [] : [value];
export const isCall = (item) => ['function_call', 'custom_tool_call', 'local_shell_call', 'tool_call'].includes(item?.type);
export const isResult = (item) => /(?:call|tool).*(?:output|result)/.test(item?.type || '') || item?.role === 'tool';
export const callKey = (item) => item?.call_id || item?.tool_call_id || null;

export function requestSessionId(event) {
  const value = event?.payload?.request_body?.client_metadata?.thread_id || event?.payload?.thread_id ||
    event?.thread_id || event?.body_json?.client_metadata?.thread_id;
  return typeof value === 'string' && value ? value : null;
}

export function requestScope(events, threadId, runId) {
  // Run 0 is shared by external clients. A mixed run is not a thread identity either.
  const allowRun = runId != null && (!threadId || (runId !== 0 && !events.some(event =>
    event.runId === runId && requestSessionId(event) && requestSessionId(event) !== threadId)));
  return event => {
    const id = requestSessionId(event);
    return threadId && id ? id === threadId : allowRun && event.runId === runId;
  };
}

function resolvedThread(event, threads) {
  return requestSessionId(event) || threads?.get(event?.runId);
}

export function matchesRequest(request, event, threads) {
  const thread = requestSessionId(event);
  if (thread && thread !== resolvedThread(request, threads)) return false;
  if (isSetup(event) && !isSetup(request)) return false;
  if (event.payload?.phase === 'generation' && isSetup(request)) return false;
  const connection = event.payload?.connection_id || event.connection_id;
  const owner = request.payload?.connection_id || request.connection_id;
  if (connection && owner && connection !== owner) return false;
  const turn = event.payload?.turn_id || event.turn_id;
  const expected = request.payload?.request_body?.client_metadata?.turn_id || request.payload?.turn_id;
  return !turn || !expected || turn === expected;
}

// A provider may omit client_metadata on every request. Group resumed runs
// only when the CLI identifies the thread and no evidence contradicts it.
export function nativeRunThreads(events) {
  const threads = new Map();
  const confirmed = new Set();
  for (const event of events) {
    if (!(event.runId > 0)) continue;
    const thread = requestSessionId(event);
    if (!thread) continue;
    if (event.type === 'thread.started' && event.stream === 'stdout') confirmed.add(event.runId);
    if (!threads.has(event.runId)) threads.set(event.runId, thread);
    else if (threads.get(event.runId) !== thread) threads.set(event.runId, null);
  }
  for (const run of threads.keys()) if (!confirmed.has(run) || !threads.get(run)) threads.delete(run);
  return threads;
}

export function sameContextSession(left, right, threads) {
  if (left === right) return true;
  const a = resolvedThread(left, threads);
  const b = resolvedThread(right, threads);
  if (a || b) return Boolean(a && b && a === b);
  if (left?.runId !== right?.runId) return false;
  if (left?.runId) return true;
  const socket = event => event?.payload?.connection_id || event?.connection_id || event?.payload?.transport_request_id || event?.request_id;
  return Boolean(socket(left) && socket(left) === socket(right));
}

function appendOutput(record, event, item) {
  if (record.outputSources.some(entry => entry.eventId === event.id)) return;
  const payload = event.payload;
  const id = item.id || payload.item_id;
  if (id) {
    const previous = record.itemsById.get(id);
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(item)) record.issues.push('同一输出项 ID 对应不同内容');
      return;
    }
    record.itemsById.set(id, item);
  }
  record.output.push(item);
  record.outputSources.push({ eventId: event.id, sourceEventId: payload.source_event_id || event.id,
    source: payload.output_source || 'output_item.done' });
}

// A terminal snapshot can confirm item identity, but must never reorder the
// streamed items or substitute for a missing output_item.done.
function checkTerminalIds(record, terminal) {
  const ids = terminal.map(item => item?.id).filter(Boolean);
  const unique = new Set(ids);
  if (unique.size !== ids.length) {
    record.issues.push('最终响应含重复的输出项 ID');
  } else if (record.itemsById.size === record.output.length && ids.some(id => !record.itemsById.has(id))) {
    record.issues.push('流式输出项 ID 与最终响应不一致');
  }
}

export function buildContextChain(events, selectedId, threads = nativeRunThreads(events)) {
  const sources = new Map(events.map((event) => [event.id, event]));
  const selected = sources.get(selectedId);
  const records = [];
  const active = new Map();
  const responses = new Map();
  const responseOwners = new Map();
  const responseKey = (record, id) => JSON.stringify([resolvedThread(record.event, threads) || record.event.runId, id]);
  const streamKey = (event) => JSON.stringify([event.runId, event.payload?.transport_request_id || event.request_id ||
    sources.get(event.payload?.source_event_id)?.request_id || event.payload?.connection_id || event.connection_id]);
  const truncated = (event) => event?.body_truncated || event?.body_json_truncated;
  for (const [index, event] of events.entries()) {
    if (event.type === 'model.request') {
      if (selected && !sameContextSession(event, selected, threads)) { active.delete(streamKey(event)); continue; }
      const body = event.payload?.request_body;
      if (!body || typeof body !== 'object') continue;
      const key = streamKey(event);
      const priorActive = active.get(key);
      const source = sources.get(event.payload?.source_event_id);
      const inputKey = Object.hasOwn(body, 'input') ? 'input' : 'messages';
      const record = { event, body, index, output: [], outputSources: [], itemsById: new Map(), response: null, issues: [], completedIndex: Infinity,
        streaming: body.stream === true || event.payload?.transport === 'ws' || source?.type === 'network.ws.frame',
        parentId: null, snapshotIssues: [], linked: [] };
      if (truncated(source)) record.snapshotIssues.push('链路中存在截断请求');
      if (body.conversation || list(body[inputKey]).some(item => item?.type === 'item_reference')) record.snapshotIssues.push('存在未展开的服务端会话或输入项引用，不能确认完整上下文');
      // Resolve at the instant this request arrived, not using future completions.
      // A later duplicate response ID or missing-frame recovery cannot rewrite history.
      if (body.previous_response_id) {
        const parent = responses.get(responseKey(record, body.previous_response_id));
        // A CLI-confirmed thread can fill a missing tag only inside its run.
        if (!parent || (parent.event.runId !== event.runId && (!requestSessionId(parent.event) || !requestSessionId(event)))) {
          record.snapshotIssues.push(`未找到可安全关联的前序响应：${body.previous_response_id}`);
        } else {
          const status = parent.response?.payload?.status || parent.response?.payload?.response?.status;
          if (parent.error || parent.issues.length || (status && status !== 'completed')) {
            record.snapshotIssues.push('前序响应不完整或未成功完成，停止关联', ...parent.issues);
          } else {
            record.parentId = parent.event.id;
            record.snapshotIssues.push(...parent.snapshotIssues);
            record.linked = parent.linked.map(entry => entry.origin === 'sent' ? { ...entry, origin: 'history' } : entry);
            parent.output.forEach((value, i) => record.linked.push({ value, requestId: parent.event.id, ...parent.outputSources[i], origin: 'response' }));
          }
        }
      }
      list(body[inputKey]).forEach((value, i) => record.linked.push({ value, requestId: event.id, source: `${inputKey}[${i}]`, origin: 'sent' }));
      if (priorActive && !priorActive.response && !priorActive.error) {
        priorActive.issues.push('后续请求开始前未捕获终止响应');
        record.issues.push('同一传输存在未结束请求，响应归属可能不完整');
      }
      records.push(record);
      active.set(key, record);
      continue;
    }
    const key = streamKey(event);
    const record = active.get(key);
    const id = event.payload?.response_id || event.payload?.response?.id;
    const ownerKey = id && JSON.stringify([key, id]);
    if (!record || !matchesRequest(record.event, event, threads)) {
      // Remember excluded frames too: a later untagged terminal on this socket
      // must not be adopted by a different thread's newly active request.
      if (ownerKey && !responseOwners.has(ownerKey)) responseOwners.set(ownerKey, null);
      continue;
    }
    if (event.type?.startsWith('network.') && (truncated(event) || event.body_decode_error)) {
      if ((event.direction === 'client_to_server' || event.type === 'network.request') && !event.body_json) active.delete(key);
      else if (!record.response) record.issues.push(event.body_decode_error ? '响应解码失败，无法确认续接输入' : '响应捕获已截断，无法确认续接输入');
    }
    if (!event.type?.startsWith('model.')) continue;
    const knownOwner = ownerKey && responseOwners.get(ownerKey);
    if (ownerKey && knownOwner === null && !requestSessionId(event)) continue;
    if (knownOwner && knownOwner !== record) {
      if (event.type === 'model.response.completed' && !record.responseId) {
        responses.set(responseKey(record, id), null);
        record.issues.push('重复 response_id，引用关系不确定');
      }
      // Never attach a delayed event from a finished response to the new request.
      continue;
    }
    if (record.response || record.error) continue;
    if (id && record.responseId && id !== record.responseId) {
      record.issues.push('同一传输的响应 ID 不一致，无法确认响应归属');
      continue;
    }
    if (id) { record.responseId = id; responseOwners.set(ownerKey, record); }
    if (truncated(sources.get(event.payload?.source_event_id))) record.issues.push('响应捕获已截断，无法确认续接输入');
    const item = event.payload?.item || event.payload?.message;
    // Text-only streams are display evidence, not output items for continuation.
    if (event.type === 'model.response.delta' || (event.type === 'model.response.message' && !item)) {
      (record.replyFragments ??= []).push(event);
    }
    if (['model.response.item', 'model.response.message', 'model.tool_call'].includes(event.type) && item) {
      appendOutput(record, event, item);
    }
    if (event.type === 'model.response.completed') {
      record.response = event;
      record.completedIndex = index;
      const terminal = event.payload?.response?.output;
      if (record.streaming || record.outputSources.some(entry => entry.source === 'output_item.done')) {
        // Native continuation consumes OutputItemDone in arrival order. The
        // terminal snapshot is independent evidence, not extra native history.
        if (Array.isArray(terminal) && terminal.length > record.output.length) record.issues.push('流式完成项缺失；最终响应仅供审计，不能作为已验证的原生续接输入');
        else if (Array.isArray(terminal) && terminal.length) checkTerminalIds(record, terminal);
        if (!record.output.length && !Array.isArray(terminal)) record.issues.push('前序响应没有保留输出项，历史可能不完整');
      } else if (Array.isArray(terminal)) {
        record.output = terminal.slice();
        record.outputSources = terminal.map((value, i) => ({ eventId: event.id, source: `response.output[${i}]` }));
      } else record.issues.push('前序响应没有保留输出项，历史可能不完整');
      if (id) {
        const key = responseKey(record, id);
        if (responses.has(key)) {
          record.issues.push('重复 response_id，引用关系不确定');
          responses.set(key, null);
        }
        else responses.set(key, record);
      }
    }
    if (event.type === 'model.response.error') {
      record.error = event;
      record.completedIndex = index;
    }
  }
  const current = records.find((record) => record.event.id === selectedId)
    || records.filter((record) => record.index <= events.findIndex((event) => event.id === selectedId)).at(-1)
    || records.at(-1);
  if (!current) return null;
  const ancestry = [];
  const seen = new Set();
  const byId = new Map(records.map(record => [record.event.id, record]));
  let cursor = current;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    ancestry.unshift(cursor);
    cursor = byId.get(cursor.parentId);
  }
  // Pair a model-issued call only with later results carrying the same explicit ID.
  const calls = [];
  const visibleRecords = records.filter(record => record.index <= current.index);
  visibleRecords.forEach((record) => record.output.forEach((item, index) => {
    if (!isCall(item)) return;
    const id = callKey(item);
    const results = [];
    const reused = id && visibleRecords.find((next) => next.index > record.index && next.output.some((entry) => isCall(entry) && callKey(entry) === id));
    if (id) visibleRecords.filter((next) => next.index > record.index && (!reused || next.index <= reused.index)).forEach((next) => {
      const inputKey = Object.hasOwn(next.body, 'input') ? 'input' : 'messages';
      list(next.body.input ?? next.body.messages).forEach((value, inputIndex) => {
        if (isResult(value) && callKey(value) === id) results.push({ value, requestId: next.event.id, source: `${inputKey}[${inputIndex}]` });
      });
    });
    calls.push({ item, requestId: record.event.id, source: record.outputSources[index]?.source, results });
  }));
  return { current, records, ancestry, linked: current.linked, calls, issues: [...new Set(current.snapshotIssues)] };
}
