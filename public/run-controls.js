export function runControlState({ runnerState = 'idle', startPending = false, stopPending = false, connected = true } = {}) {
  const busy = startPending || runnerState === 'running';
  return {
    busy,
    action: busy ? 'stop' : 'send',
    label: busy ? stopPending ? '正在停止' : '停止' : '发送',
    disabled: !connected || (busy && stopPending),
    title: !connected ? '连接已断开，正在重连' : busy ? stopPending ? '等待当前任务退出' : '停止生成，保留已收到的内容' : '发送消息',
  };
}
