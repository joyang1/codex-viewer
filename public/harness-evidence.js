const boundaryTypes = new Set(['thread.started', 'turn.started', 'turn.completed', 'turn.failed']);
const executionTypes = new Set(['command_execution', 'file_change', 'mcp_tool_call', 'collab_tool_call', 'web_search', 'tool_call', 'function_call_output']);

export function requestTransportMode(event) {
  const body = event.payload?.request_body || {};
  if (body.generate === false) return '预热 / 设置';
  return body.previous_response_id ? '引用续接' : '未带续接引用';
}

export function inspectHarnessEvidence(events, runId) {
  // A viewer run groups captured traffic; it is not a native thread/turn ID.
  const cli = events.filter((event) => event.runId === runId && event.stream === 'stdout');
  const boundaries = cli.filter((event) => boundaryTypes.has(event.type));
  const threadIds = [...new Set(boundaries.filter((event) => event.type === 'thread.started')
    .map((event) => event.payload?.thread_id).filter((id) => typeof id === 'string' && id))];
  const relatedRuns = [...new Set(events.filter((event) => event.stream === 'stdout' && event.type === 'thread.started'
    && threadIds.includes(event.payload?.thread_id)).map((event) => event.runId))];
  const executions = new Map();
  let segment = 0;
  for (const event of cli) {
    if (event.type === 'thread.started' || event.type === 'turn.started') segment += 1;
    if (!['item.started', 'item.updated', 'item.completed'].includes(event.type)) continue;
    const item = event.payload?.item;
    if (!executionTypes.has(item?.type)) continue;
    const key = item.id ? `${segment}:${item.id}` : event.id;
    executions.set(key, { event, item });
  }
  return { threadIds, relatedRuns, boundaries, executions: [...executions.values()] };
}
