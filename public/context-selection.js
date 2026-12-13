export function describeRequestSequence(requests, selectedId) {
  let generation = 0;
  let prewarm = 0;
  const turns = new Map();
  const entries = requests.map((event, index) => {
    const body = event.payload?.request_body || {};
    const setup = body.generate === false;
    const turnId = body.client_metadata?.turn_id || null;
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
      turnId, turnCallIndex, runId: event.runId ?? null };
  });
  const latest = entries.findLast((entry) => !entry.setup) || entries.at(-1) || null;
  const selected = entries.find((entry) => entry.requestId === selectedId) || null;
  return { entries, selected, latest, total: entries.length, generation, prewarm,
    laterGenerations: selected ? entries.filter((entry) => !entry.setup && entry.wireIndex > selected.wireIndex).length : 0 };
}
