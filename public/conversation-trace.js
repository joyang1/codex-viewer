import { nativeThreadId } from './native-session.js';

const identity = event => event.payload?.request_body?.client_metadata?.thread_id
  || event.body_json?.client_metadata?.thread_id
  || (['thread.started', 'native.context'].includes(event.type) ? event.payload?.thread_id : null);
const transport = event => event.payload?.transport_request_id || event.request_id;

export function conversationTraceEvents(events, conversation) {
  const threadId = nativeThreadId(conversation);
  const runs = new Set([...(conversation?.turns || []).map(turn => turn.run_id), conversation?.pendingTurn?.run_id, conversation?.pending_turn?.run_id].filter(Number.isFinite));
  if (!threadId && !runs.size) return [];
  const threads = new Map();
  const streams = new Map();
  for (const event of events) {
    const id = identity(event);
    if (!id) continue;
    if (!threads.has(event.runId)) threads.set(event.runId, new Set());
    threads.get(event.runId).add(id);
    if (id === threadId && event.runId != null) runs.add(event.runId);
    if (transport(event)) {
      const key = `${event.runId}:${transport(event)}`;
      if (!streams.has(key)) streams.set(key, new Set());
      streams.get(key).add(id);
    }
  }
  return events.filter(event => {
    const id = identity(event);
    if (threadId && id) return id === threadId;
    if (!runs.has(event.runId)) return false;
    if (!threadId) return true;
    const owners = streams.get(`${event.runId}:${transport(event)}`) || threads.get(event.runId);
    // Ambiguous shared-run events stay in All captures, not in a guessed session.
    return !owners?.size || (owners.size === 1 && owners.has(threadId));
  });
}
