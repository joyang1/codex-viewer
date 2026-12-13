export function conversationFailure(events, runId, status) {
  if (status?.state === 'exited' && ([0, 130].includes(status.exitCode) || [2, 15, 'SIGINT', 'SIGTERM'].includes(status.signal))) return null;
  const event = events.findLast(item => item.runId === runId && ['session.failed', 'session.start_failed', 'turn.failed'].includes(item.type));
  const failed = status?.state === 'failed' || (Number.isFinite(status?.exitCode) && ![0, 130].includes(status.exitCode));
  if (!event && !failed) return null;
  let value = event?.payload?.error || event?.payload?.message || event?.summary || status?.error;
  if (value && typeof value === 'object') value = value.message || value.error?.message || JSON.stringify(value);
  return { message: typeof value === 'string' ? value.slice(-4096) : `Codex exited with code ${status?.exitCode ?? 'unknown'}.`, exit_code: status?.exitCode ?? event?.payload?.exit_code ?? null };
}
