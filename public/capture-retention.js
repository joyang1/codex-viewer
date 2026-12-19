const evidenceTypes = new Set([
  'session.request', 'session.failed', 'session.start_failed', 'session.completed', 'session.stopped', 'session.interrupted',
  'thread.started', 'turn.started', 'turn.completed', 'turn.failed', 'item.completed',
  'network.request', 'network.response', 'network.error', 'network.ws.error', 'network.http.request', 'network.http.response'
]);

export function isContextEvidence(event) {
  if (event.type?.startsWith('model.')) return event.type !== 'model.response.delta';
  if (evidenceTypes.has(event.type)) return true;
  const type = event.body_json?.type;
  // Preserve unknown protocol/control frames too; a newer Codex version may
  // introduce context updates that this viewer cannot yet interpret.
  if (event.type === 'network.ws.frame') return !/\.delta$/.test(type || '');
  return ['response.create', 'response.output_item.done', 'response.completed', 'response.failed', 'response.incomplete', 'error'].includes(type);
}

function priority(event) {
  if (isContextEvidence(event)) return 2;
  if (event.type === 'model.response.delta' || /\.delta$/.test(event.body_json?.type || '')) return 0;
  return 1;
}

// Only a preceding successful turn from the same run can stand in for a
// session completion. Never infer a stop or interruption from turn output.
function redundantCompletion(event, completed) {
  if (!event.runId || event.stream === 'stderr') return false;
  if (event.type === 'turn.completed') completed.add(event.runId);
  if (['turn.started', 'turn.failed', 'session.request'].includes(event.type)) completed.delete(event.runId);
  return event.type === 'session.completed' && completed.has(event.runId);
}

export function countEvidenceDrops(removed, retained) {
  if (!removed.length) return 0;
  const completed = new Set();
  if (removed.some(event => event.type === 'session.completed')) {
    for (const event of retained) redundantCompletion(event, completed);
  }
  return removed.filter(event => isContextEvidence(event) &&
    !(event.type === 'session.completed' && completed.has(event.runId))).length;
}

export function retainCaptureEvent(events, event, limit) {
  events.push(event);
  return trimCaptureEvents(events, limit);
}

// A restored archive may exceed the new soft budget by thousands of entries.
// Compact in place, keeping the order of the surviving evidence.
export function trimCaptureEvents(events, limit) {
  const excess = events.length - Math.max(1, Math.floor(Number(limit) || 3000));
  if (excess <= 0) return [];
  const removed = [];
  for (const level of [0, 1, 2]) {
    const completed = level === 2 ? new Set() : null;
    let kept = 0;
    for (const event of events) {
      if (removed.length < excess && (completed ? redundantCompletion(event, completed) : priority(event) === level)) {
        if (excess === 1) return events.splice(kept, 1);
        removed.push(event);
      } else {
        events[kept++] = event;
      }
    }
    events.length = kept;
    if (removed.length === excess) break;
  }
  return removed;
}
