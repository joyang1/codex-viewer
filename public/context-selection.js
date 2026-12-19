export function isSetup(event) {
  const p = event.payload;
  return p?.request_body?.generate === false || p?.request_phase === 'setup' || p?.phase === 'setup';
}

export function failedResponse(event) {
  const p = event.payload;
  return ['failed', 'incomplete', 'cancelled', 'canceled'].includes(p?.status || p?.response?.status);
}

export function describeRequestSequence(requests, selectedId) {
  let generation = 0;
  let prewarm = 0;
  let retries = 0;
  const turns = new Map();
  const entries = requests.map((event, index) => {
    const body = event.payload?.request_body || {};
    const setup = isSetup(event);
    const turnId = body.client_metadata?.turn_id || event.payload?.turn_id || null;
    const retry = !setup && Number(body.client_metadata?.retry_attempt || event.payload?.retry_attempt)>0;
    if (retry) retries++;
    let turnCallIndex = null;
    if (setup) prewarm++;
    else {
      generation++;
      if (turnId) {
        turns.set(turnId, (turns.get(turnId) || 0) + 1);
        turnCallIndex = turns.get(turnId);
      }
    }
    return { requestId: event.id, wireIndex: index + 1, setup, generationIndex: setup ? null : generation,
      retry, turnId, turnCallIndex, runId: event.runId ?? null };
  });
  const latest = entries.findLast((entry) => !entry.setup) || entries.at(-1) || null;
  const selected = entries.find((entry) => entry.requestId === selectedId) || null;
  return { entries, selected, latest, total: entries.length, generation, prewarm, retries,
    laterGenerations: selected ? entries.filter((entry) => !entry.setup && entry.wireIndex > selected.wireIndex).length : 0 };
}
