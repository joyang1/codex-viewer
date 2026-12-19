// Accept a single Responses output message, never arbitrary nested tool/trace text.
export function assistantMessageText(item) {
  if (!item || (item.type && item.type !== 'message')) return '';
  if (item.role !== 'assistant' && (item.role != null || item.type !== 'message')) return '';
  if (typeof item.content === 'string') return item.content;
  if (!Array.isArray(item.content)) return '';
  return item.content
    .filter((part) => (part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
}

// Only captured assistant text is retained. Opaque reasoning and tool output are not prose.
export function capturedAssistantText(events, runId) {
  return capturedAssistantMessages(events, runId).join('\n\n').trim();
}

export function capturedAssistantMessages(events, runId) {
  const messages = [];
  const byItem = new Map();
  const byIndex = new Map();
  const seen = new Set();
  const finished = new Set();
  function messageFor(request, id, index) {
    const key = JSON.stringify([request, id]);
    const slot = JSON.stringify([request, index ?? 0]);
    let message = id && byItem.get(key);
    // Some deltas have only output_index; a later snapshot supplies the item ID.
    if (!message && (!id || !byIndex.get(slot)?.id)) message = byIndex.get(slot);
    if (!message) {
      message = { parts: new Map() };
      messages.push(message);
    }
    if (id) {
      message.id = id;
      byItem.set(key, message);
    }
    if (index != null || !id) byIndex.set(slot, message);
    return message;
  }
  for (const event of events) {
    if (event.runId !== runId) continue;
    const payload = event.payload || {};
    const terminal = event.type === 'model.response.completed' || event.type === 'model.response.error';
    if (!terminal && event.type !== 'model.response.delta' && event.type !== 'model.response.message') continue;
    const response = payload.response_id || payload.response?.id;
    const request = payload.transport_request_id ||
      (['http', 'http-sse'].includes(payload.transport) && payload.source_event_id) || response || null;
    const scope = JSON.stringify([request, response]);
    if ((request || response) && finished.has(scope)) continue;
    if (terminal) {
      finished.add(scope);
      const output = payload.response?.output;
      if (!Array.isArray(output)) continue;
      for (const [index, item] of output.entries()) {
        const text = assistantMessageText(item);
        if (text) messageFor(request, item.id, index).text = text;
      }
      continue;
    }
    if (payload.message?.role && payload.message.role !== 'assistant') continue;
    const id = payload.item_id || payload.message?.id;
    const message = messageFor(request, id, payload.output_index);
    if (message.text != null) continue;
    if (event.type === 'model.response.message' && payload.output_source !== 'output_text.done') {
      if (typeof payload.text === 'string' && payload.text) message.text = payload.text;
      continue;
    }
    const index = payload.content_index ?? 0;
    const part = message.parts.get(index) || { text: '' };
    if (part.done) continue;
    if (payload.output_source === 'output_text.done') {
      part.text = payload.text;
      part.done = true;
    } else if (typeof payload.delta === 'string') {
      // One HTTP capture can contain many identical deltas. Deduplicate replays only.
      const source = payload.transport === 'http-sse' && payload.sse_index == null
        ? event.id : payload.source_event_id || event.id;
      const key = JSON.stringify([request, source, payload.sse_index]);
      if (source && seen.has(key)) continue;
      if (source) seen.add(key);
      part.text += payload.delta;
    }
    message.parts.set(index, part);
  }
  return messages
    .map((message) => message.text ?? [...message.parts].sort(([a], [b]) => a - b).map(([, part]) => part.text).join(''))
    .filter((text) => typeof text === 'string' && text.trim());
}
