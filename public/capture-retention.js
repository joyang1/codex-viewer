export function isContextEvidence(event) {
  if (event.type?.startsWith('model.')) return event.type !== 'model.response.delta';
  if (['session.request', 'session.failed', 'session.start_failed', 'thread.started', 'turn.started', 'turn.completed', 'turn.failed', 'item.completed'].includes(event.type)) return true;
  if (['network.request', 'network.response', 'network.error', 'network.http.request', 'network.http.response'].includes(event.type)) return true;
  const type = event.body_json?.type;
  // Preserve unknown protocol/control frames too; a newer Codex version may
  // introduce context updates that this viewer cannot yet interpret.
  if (event.type === 'network.ws.frame') return !/\.delta$/.test(type || '');
  return ['response.create', 'response.output_item.done', 'response.completed', 'response.failed', 'response.incomplete', 'error'].includes(type);
}

function priority(event) {
  if (event.type === 'model.response.delta' || /\.delta$/.test(event.body_json?.type || '')) return 0;
  return isContextEvidence(event) ? 2 : 1;
}

export function retainCaptureEvent(events, event, limit) {
  events.push(event);
  const removed = [];
  // Stream tokens must not evict the request/response envelopes needed for lineage.
  while (events.length > Math.max(1, Number(limit) || 3000)) {
    let candidate = 0;
    let lowest = priority(events[0]);
    for (let index = 1; index < events.length && lowest > 0; index++) {
      const value = priority(events[index]);
      if (value < lowest) { candidate = index; lowest = value; }
    }
    // The event budget is soft: never discard context to satisfy a display cap.
    // Long sessions can exceed it; the server checkpoints evidence to local disk.
    if (lowest === 2) break;
    removed.push(...events.splice(candidate, 1));
  }
  return removed;
}
