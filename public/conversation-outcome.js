export function conversationFailure(events, runId, status) {
  if (status?.outcome === 'stopped' || status?.outcome === 'interrupted') return null;
  if (
    status?.state === 'exited' &&
    ([0, 130].includes(status.exitCode) || [2, 15, 'SIGINT', 'SIGTERM'].includes(status.signal))
  )
    return null;
  const lastOf = (types) =>
    runId == null ? null : events.findLast((item) => item.runId === runId && types.includes(item.type));
  const event =
    lastOf(['session.failed', 'session.start_failed', 'session.completed', 'session.stopped', 'session.interrupted']) ||
    lastOf(['turn.failed', 'turn.completed']);
  const failed =
    status?.state === 'failed' || (Number.isFinite(status?.exitCode) && ![0, 130].includes(status.exitCode));
  const failure = event?.type.endsWith('failed') ? event : null;
  if (!failure && !failed) return null;
  const network = (status?.outcome || event?.payload?.outcome) === 'network_error';
  const cause =
    network &&
    events.findLast((item) => item.runId === runId && ['network.error', 'network.ws.error'].includes(item.type));
  let value =
    cause?.summary || failure?.payload?.error || failure?.payload?.message || failure?.summary || status?.error;
  if (value && typeof value === 'object') value = value.message || value.error?.message || JSON.stringify(value);
  return {
    ...(network ? { network: true } : {}),
    message:
      typeof value === 'string' ? value.slice(-4096) : `Codex exited with code ${status?.exitCode ?? 'unknown'}.`,
    exit_code: status?.exitCode ?? event?.payload?.exit_code ?? null
  };
}
