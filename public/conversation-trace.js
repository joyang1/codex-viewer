import { nativeThreadId } from './native-session.js';
import { matchesRequest, requestSessionId as identity } from './context-chain.js';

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
  const matches = e => (!key || stream(e) === key) && matchesRequest(e, selected);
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
