// A reconnect may see a different task than the one submitted by this tab.
export function pendingSnapshot(pending, snapshot) {
  if (!pending) return null;
  const { native_session: session, events = [], status = {}, runId } = snapshot;
  const submission = pending.submission_id;
  const matched = submission && session?.submission_id === submission && session.run_id === runId;
  const old =
    submission &&
    events.findLast((event) => event.type === 'session.request' && event.payload?.submission_id === submission);
  const owner = matched ? session.run_id : (old?.runId ?? pending.run_id);
  const current = owner != null && owner === runId && (!submission || matched || (old && !session?.submission_id));
  if (current && status.state && status.state !== 'idle') return { runId: owner, status };
  if (!old && submission && !pending.accepted) return { unconfirmed: true };
  // A draining CLI may emit turn.completed after the user has already stopped it.
  const lastOf = (types) => events.findLast((event) => event.runId === owner && types.includes(event.type));
  const last =
    owner != null &&
    (!submission || old || matched) &&
    (lastOf(['session.completed', 'session.failed', 'session.stopped', 'session.interrupted']) ||
      lastOf(['turn.completed', 'turn.failed']));
  if (last?.type === 'session.stopped' && last.payload?.stopped)
    return { runId: owner, status: { state: 'exited', outcome: 'stopped' } };
  if (last?.type?.endsWith('.completed')) return { runId: owner, status: { state: 'exited', exitCode: 0 } };
  if (last?.type?.endsWith('.failed'))
    return { runId: owner, status: { state: 'failed', outcome: last.payload?.outcome } };
  return { runId: old || !submission || matched ? owner : null, status: { state: 'exited', outcome: 'interrupted' } };
}

export function runControlState({
  runnerState = 'idle',
  startPending = false,
  stopPending = false,
  connected = true
} = {}) {
  const busy = startPending || runnerState === 'running';
  return {
    busy,
    action: busy ? 'stop' : 'send',
    label: busy ? (stopPending ? '正在停止' : '停止') : '发送',
    disabled: !connected || (busy && stopPending),
    title: !connected
      ? '连接已断开，正在重连'
      : busy
        ? stopPending
          ? '等待当前任务退出'
          : '停止生成，保留已收到的内容'
        : '发送消息'
  };
}
