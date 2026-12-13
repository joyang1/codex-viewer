export function nativeThreadId(conversation) {
  const id = conversation?.native_thread_id;
  return typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ? id : null;
}

export function needsNativeSession(conversation) {
  return !nativeThreadId(conversation) && Boolean(conversation?.turns?.length || conversation?.compacted_summary);
}

export function nativeTaskPayload({ task, cwd, model, attachments, conversation }) {
  if (needsNativeSession(conversation)) throw new Error('此记录没有原生 Codex 会话 ID，仅供查看。请新建对话；旧历史不会作为文本重新注入。');
  return { type: 'start', task, cwd, model, attachments, thread_id: nativeThreadId(conversation) || undefined };
}
