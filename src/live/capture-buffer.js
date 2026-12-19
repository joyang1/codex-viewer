import { isContextEvidence, retainCaptureEvent, trimCaptureEvents } from '../../public/capture-retention.js';

// Byte cap is hard even when all remaining events are context evidence.
export function createCaptureBuffer(events, limit, byteLimit) {
  const sizes = new Map();
  let bytes = 0;
  function measure(event) {
    const n = Buffer.byteLength(JSON.stringify(event));
    if (n > byteLimit) return false;
    sizes.set(event.id, n);
    bytes += n;
    return true;
  }
  function forget(event) {
    bytes -= sizes.get(event.id) || 0;
    sizes.delete(event.id);
  }
  function trim(removed) {
    let count = 0;
    while (bytes > byteLimit && count < events.length) {
      const oldest = events[count++];
      forget(oldest);
      removed.push(oldest);
    }
    if (count) events.splice(0, count);
    return removed;
  }
  const initialDrops = [];
  let kept = 0;
  for (const event of events) {
    if (measure(event)) events[kept++] = event;
    else initialDrops.push(event);
  }
  events.length = kept;
  for (const old of trimCaptureEvents(events, limit)) {
    forget(old);
    initialDrops.push(old);
  }
  return {
    initialDrops: trim(initialDrops),
    add(event) {
      // Evicting older evidence cannot make a single oversized event fit.
      if (!measure(event)) return [event];
      // Above the soft cap every survivor is evidence. Avoid rescanning it for every token.
      if (limit >= 1 && events.length > limit && event.type !== 'session.completed') {
        if (!isContextEvidence(event)) {
          forget(event);
          return [event];
        }
        events.push(event);
        return trim([]);
      }
      const removed = retainCaptureEvent(events, event, limit);
      for (const old of removed) forget(old);
      return trim(removed);
    },
    get bytes() {
      return bytes;
    }
  };
}
