// Only captured assistant text is retained. Opaque reasoning and tool output are not prose.
export function capturedAssistantText(events, runId) {
  const messages = new Map();
  const seen = new Set();
  for (const event of events) {
    if (event.runId !== runId || !['model.response.delta', 'model.response.message'].includes(event.type)) continue;
    const payload = event.payload || {};
    const source = payload.source_event_id || event.id;
    if (source && seen.has(source)) continue;
    if (source) seen.add(source);
    const key = payload.item_id || payload.message?.id || payload.response_id || 'unidentified';
    const previous = messages.get(key) || '';
    if (event.type === 'model.response.delta' && typeof payload.delta === 'string') {
      messages.set(key, previous + payload.delta);
    } else if (typeof payload.text === 'string') {
      messages.set(key, payload.text);
    }
  }
  return [...messages.values()].filter((text) => text.trim()).join('\n\n').trim();
}
