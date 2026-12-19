function exportRecord(record) {
  return {
    request_id: record.event.id,
    run_id: record.event.runId ?? null,
    turn_id: record.body.client_metadata?.turn_id || null,
    source_event_id: record.event.payload?.source_event_id ?? null,
    body: record.body,
    response_id: record.response?.payload?.response_id || record.response?.payload?.response?.id || record.error?.payload?.response_id || null,
    response: record.response?.payload?.response || record.error?.payload?.response || null,
    response_error: record.error?.payload?.error || null,
    output: record.output,
    output_sources: record.outputSources,
    issues: record.issues,
  };
}

// The effective input snapshot and the observed session ledger are distinct.
// A resend/compaction baseline must not have older, discarded input appended to it.
export function buildContextAudit(context) {
  const { chain } = context;
  return {
    format: 'codex-viewer.context.v1',
    scope: 'captured-linked-context',
    selected_request_id: context.event.id,
    run_id: context.event.runId ?? null,
    thread_id: context.nativeThreadId,
    snapshot_at: 'before-selected-model-request',
    capture: {
      notice: 'Captured evidence only. Missing history and server-side state are not reconstructed. Historical declarations are not assumed to remain active.',
      current_request_source_available: context.sourceAvailable,
      all_referenced_wire_sources_available: context.missingEvidenceIds.length === 0,
      missing_wire_source_ids: context.missingEvidenceIds,
      current_request_truncated: context.truncated,
      legacy_viewer_replay: Boolean(context.legacyReplay),
      issues: chain.issues,
    },
    context: {
      baseline_request_id: chain.ancestry[0].event.id,
      response_reference_chain_resolved: chain.issues.length === 0,
      ...Object.fromEntries(['instructions', 'tools'].filter((key) => Object.hasOwn(context.body, key)).map((key) => [key, context.body[key]])),
      input: chain.linked.map((entry) => entry.value),
      input_sources: chain.linked.map(({ value, ...source }) => source),
      declarations: chain.ancestry.flatMap((record) => {
        const fields = ['instructions', 'tools'].filter((key) => Object.hasOwn(record.body, key));
        return fields.length ? [{
          request_id: record.event.id,
          origin: record === chain.current ? 'current' : 'historical',
          ...Object.fromEntries(fields.map((key) => [key, record.body[key]])),
        }] : [];
      }),
    },
    requests: chain.ancestry.map(exportRecord),
    conversation: {
      scope: 'captured-session-requests-through-selected-request',
      notice: 'Session audit history, not additional model input. Earlier baselines remain available after resends or compaction. Later requests are excluded; captured responses to each listed request are recorded separately.',
      requests: context.conversationRecords.map(exportRecord),
    },
  };
}

export function buildContextExport(context) {
  if (context.scope !== 'linked') return context.body;
  const { chain, sequence } = context;
  const { previous_response_id, ...fields } = context.body;
  return {
    format: 'codex-viewer.context.v2',
    scope: 'model-input-snapshot',
    selection: {
      request_id: context.event.id,
      thread_id: context.nativeThreadId,
      turn_id: sequence.selected?.turnId ?? null,
      run_id: context.event.runId ?? null,
      wire_request_index: sequence.selected?.wireIndex ?? null,
      generation_request_index: sequence.selected?.generationIndex ?? null,
      total_wire_requests: sequence.total,
      total_generation_requests: sequence.generation,
      prewarm_requests: sequence.prewarm,
      identified_retries: sequence.retries,
      latest_generation_request_id: sequence.latest?.requestId ?? null,
      later_generation_requests: sequence.laterGenerations,
      phase: 'before-selected-request',
    },
    capture: {
      notice: 'Expanded model input from captured request/response evidence, not an original wire request or a replayable payload. No later output, hidden state or historical top-level declarations are added.',
      reference_chain_resolved: chain.issues.length === 0,
      current_request_source_available: context.sourceAvailable,
      all_referenced_wire_sources_available: context.missingEvidenceIds.length === 0,
      missing_wire_source_ids: context.missingEvidenceIds,
      current_request_truncated: context.truncated,
      legacy_viewer_replay: Boolean(context.legacyReplay),
      issues: chain.issues,
    },
    context: { ...fields, [context.inputKey]: chain.linked.map((entry) => entry.value) },
    transport: { previous_response_id: previous_response_id ?? null, sent_input_items: context.sentInput.length },
    metrics: context.requestMetrics.get(context.event.id),
    provenance: {
      baseline_request_id: chain.ancestry[0].event.id,
      input_sources: chain.linked.map(({ value, ...source }) => source),
      requests: chain.ancestry.map((record) => ({ request_id: record.event.id,
        source_event_id: record.event.payload?.source_event_id ?? null,
        response_id: record.response?.payload?.response_id || record.response?.payload?.response?.id || null })),
    },
  };
}

export function formatContextJson(context) {
  return JSON.stringify(buildContextExport(context), null, 2);
}
