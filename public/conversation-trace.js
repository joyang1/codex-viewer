import { nativeThreadId } from './native-session.js';
import { matchesRequest, requestSessionId as identity } from './context-chain.js';
import { isSetup } from './context-selection.js';

const transport = (event) => event.payload?.transport_request_id || event.request_id;
const connection = (event) => event.payload?.connection_id || event.connection_id;
const responseId = (event) => event.payload?.response_id || event.payload?.response?.id ||
  event.body_json?.response_id || event.body_json?.response?.id;

function ownership(events) {
  const threads = new Map();
  const streams = new Map();
  const connectionOwners = new Map();
  const key = (event, id) => JSON.stringify([event.runId, id]);
  function add(map, id, thread) {
    if (!map.has(id)) map.set(id, new Set());
    map.get(id).add(thread);
  }
  for (const event of events) {
    const thread = identity(event);
    if (!thread) continue;
    add(threads, event.runId, thread);
    if (transport(event)) add(streams, key(event, transport(event)), thread);
    if (connection(event)) add(connectionOwners, key(event, connection(event)), thread);
  }
  function owners(event) {
    const request = transport(event);
    const socket = connection(event);
    if (request && streams.has(key(event, request))) return streams.get(key(event, request));
    if (socket && (!request || socket === request) && connectionOwners.has(key(event, socket))) {
      return connectionOwners.get(key(event, socket));
    }
    // External CLI clients share run 0. One known thread cannot claim the others.
    return event.runId === 0 ? undefined : threads.get(event.runId);
  }
  function belongs(event, thread) {
    const id = identity(event);
    if (id) return id === thread;
    const known = owners(event);
    return known ? known.size === 1 && known.has(thread) : event.runId !== 0;
  }
  return { owners, belongs };
}

// Captures arrive in wire order. CLI, proxy and derived events have independent
// sequence counters, so sorting them together can silently reorder the turn.
export function runTraceEvents(events, selected) {
  if (selected?.runId == null) return [];
  const run = events.filter((entry) => entry.runId === selected.runId);
  const request = transport(selected);
  const { owners, belongs } = ownership(run);
  const candidates = owners(selected);
  const thread = identity(selected) || (candidates?.size === 1 && [...candidates][0]);
  if (thread) return run.filter((event) => belongs(event, thread));
  if (candidates?.size > 1) return [selected];
  if (selected.runId !== 0) return run;
  const socket = connection(selected);
  if (socket) return run.filter((e) => !identity(e) && connection(e) === socket && !owners(e));
  return request ? run.filter((e) => transport(e) === request) : [selected];
}

function unreadableInput(event) {
  return (event?.type === 'network.request' || event?.direction === 'client_to_server') &&
    (event.body_truncated || event.body_json_truncated || event.body_decode_error);
}

export function missingCaptureReason(events, selected) {
  if (unreadableInput(selected)) return selected.body_json_truncated || selected.body_truncated ? 'truncated' : 'decode';
  if (events.some(event => event.type === 'model.request' && event.payload?.request_body)) return 'unlinked';
  const run = runTraceEvents(events, selected);
  const attempt = run.findLast(event => event.type === 'session.request');
  const input = run.findLast(event => event.type === 'network.request' || event.direction === 'client_to_server');
  if (input) {
    if (input.body_json_truncated || input.body_truncated) return 'truncated';
    if (input.body_decode_error) return 'decode';
    return 'unrecognized';
  }
  if (attempt?.payload?.mode?.startsWith('native-') && attempt.payload.injected_base_urls === null) return 'bypass';
  if (attempt && run.some(event => ['turn.completed', 'item.completed'].includes(event.type))) return 'noTraffic';
  return 'missing';
}

// This is a navigation choice, not evidence that a raw event belongs to a
// particular exchange. Never cross a submission boundary or a shared run.
export function sameRunPreview(events, selectedId) {
  const selected = events.find(event => event.id === selectedId);
  if (!(selected?.runId > 0) || unreadableInput(selected) || selected.type === 'model.request') return null;
  const run = runTraceEvents(events, selected);
  const index = run.indexOf(selected);
  const start = run.findLastIndex((event, i) => i <= index && event.type === 'session.request');
  const end = run.findIndex((event, i) => i > index && event.type === 'session.request');
  const segment = run.slice(Math.max(0, start), end < 0 ? undefined : end);
  const generation = event => event.type === 'model.request' && event.payload?.request_body && !isSetup(event);
  const before = segment.slice(0, segment.indexOf(selected) + 1).findLast(event => generation(event) || unreadableInput(event));
  if (before) return generation(before) ? before : null;
  const next = segment.find(event => generation(event) || unreadableInput(event));
  return next && generation(next) ? next : null;
}

// The raw timeline follows individual frames. The inspector follows requests:
// a token_count, unrelated response or trailing CLI status is not a new input.
export function contextSelectionId(events, selectedId, follow, currentRunId) {
  if (!follow) return selectedId;
  const selected = events.findLast(event => event.id === selectedId);
  if (!selected || selected.type === 'model.request') return selectedId;
  if (!(selected.runId > 0)) return selectedId;
  // A previous run can finish after the next request reached the proxy.
  // Follow request boundaries, not the arrival order of response/status frames.
  const latest = events.findLast(event => event.type === 'model.request' ||
    event.type === 'session.request' || unreadableInput(event));
  if (latest?.runId > 0 && latest.runId !== selected.runId) {
    const thread = identity(selected);
    const sameThread = thread && thread === identity(latest);
    if (sameThread || (latest.runId === currentRunId && (!thread || !identity(latest)))) return latest.id;
  }
  const run = runTraceEvents(events, selected);
  for (let i = run.length - 1; i >= 0; i--) {
    const event = run[i];
    if (event.type === 'session.request') break;
    if (event.type === 'model.request') return event.id;
    // Don't let a previous successful request conceal a new unreadable one.
    if (unreadableInput(event)) return event.id;
  }
  return selectedId;
}

// Only search the current conversation's retained evidence. Keep the raw
// timeline live and never turn an earlier input into a new request.
export function previousTurnContext(events, conversation) {
  const turns = conversation.turns;
  const pending = conversation.pendingTurn;
  const current = pending || turns.at(-1);
  const previousCount = turns.length - (pending ? 0 : 1);
  if (previousCount < 1) return null;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.runId !== current.run_id) continue;
    if (event.type === 'session.request') break;
    if (unreadableInput(event) || (event.type === 'model.request' && !isSetup(event))) return null;
  }
  const previous = new Map();
  for (let i = 0; i < previousCount; i++) {
    if (turns[i].run_id > 0) previous.set(turns[i].run_id, i + 1);
  }
  let retained = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    const turn = previous.get(event.runId);
    if (turn && event.type === 'model.request' && event.payload?.request_body && !isSetup(event) &&
        (!retained || retained.turn < turn)) {
      retained = { id: event.id, turn, waiting: Boolean(pending) };
      if (turn === previousCount) break;
    }
  }
  return retained;
}

export function requestContextFor(events, selected, sources) {
  const run = runTraceEvents(events, selected);
  const index = run.indexOf(selected);
  const stream = event => transport(event) || sources?.get(event.payload?.source_event_id)?.request_id || connection(event);
  const key = stream(selected);
  const requests = run.filter((e) => e.type === 'model.request');
  const direct = requests.find((e) => e === selected ||
    (selected?.id && e.payload?.source_event_id === selected.id && matchesRequest(e, selected)));
  // Older captures reused one transport ID for a whole socket. Bind a late
  // terminal frame to the request preceding its first observed response frame.
  const id = responseId(selected);
  const first = id ? run.findIndex(e => responseId(e) === id && stream(e) === key) : -1;
  const earlier = run.slice(0, first >= 0 && first < index ? first + 1 : index + 1);
  // A rollout token_count has a native thread ID but no wire request ID. Some
  // providers omit client_metadata. Only use the unambiguous, same-run evidence
  // retained by runTraceEvents; never relax matching for network responses.
  const usageSnapshot = selected?.type === 'native.context' && selected.runId > 0 && !key && identity(selected);
  const matches = e => (!key || stream(e) === key) &&
    (matchesRequest(e, selected) || (usageSnapshot && !identity(e)));
  const modelRequest = direct || earlier.findLast((e) => e.type === 'model.request' && matches(e));
  return {
    sessionRequest: earlier.find((e) => e.type === 'session.request') || null,
    modelRequest:
      modelRequest ||
      earlier.findLast((e) => e.type === 'network.request' && e.message_body && matches(e)) ||
      null,
    modelRequests: direct
      ? requests.slice(0, requests.indexOf(direct) + 1)
      : earlier.filter((e) => e.type === 'model.request')
  };
}

export function conversationTraceEvents(events, conversation) {
  const threadId = nativeThreadId(conversation);
  const submissions = new Map();
  for (const turn of [...(conversation?.turns || []), conversation?.pendingTurn, conversation?.pending_turn]) {
    if (!Number.isFinite(turn?.run_id)) continue;
    if (!submissions.has(turn.run_id)) submissions.set(turn.run_id, new Set());
    submissions.get(turn.run_id).add(turn.submission_id || null);
  }
  const runs = new Set(submissions.keys());
  if (!threadId && !runs.size) return [];
  // Run numbers can restart. Reject only a proven mismatch, from that request
  // until the next boundary for the same run, before inferring thread ownership.
  const excluded = new Set();
  const scoped = events.filter(event => {
    if (event.type === 'session.request') {
      const expected = submissions.get(event.runId);
      const id = event.payload?.submission_id;
      if (expected && id && !expected.has(null) && !expected.has(id)) excluded.add(event.runId);
      else excluded.delete(event.runId);
    }
    return !excluded.has(event.runId);
  });
  if (!threadId) return scoped.filter((event) => runs.has(event.runId));
  const { belongs } = ownership(scoped);
  for (const event of scoped) {
    if (identity(event) === threadId && event.runId != null) runs.add(event.runId);
  }
  return scoped.filter((event) => runs.has(event.runId) && belongs(event, threadId));
}
