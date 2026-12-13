export const ARCHIVE_KEY = 'codex-viewer:conversation-archives:v1';

export function archiveConversation(storage, workspace, conversation) {
  const existing = JSON.parse(storage.getItem(ARCHIVE_KEY) || '[]');
  if (!Array.isArray(existing)) throw new Error('旧记录备份格式异常，未清空当前对话。');
  const archive = { workspace, saved_at: new Date().toISOString(), conversation };
  // Persist first. A storage failure must never discard the only copy of a chat.
  storage.setItem(ARCHIVE_KEY, JSON.stringify([...existing, archive]));
  return archive;
}

export function mountComposerFeedback(container) {
  const root = document.createElement('section');
  root.id = 'composerFeedback';
  root.className = 'composer-feedback';
  root.hidden = true;
  root.setAttribute('role', 'alert');
  const text = document.createElement('p');
  text.id = 'composerFeedbackMessage';
  const action = document.createElement('button');
  action.type = 'button';
  action.id = 'composerRecovery';
  action.hidden = true;
  root.append(text, action);
  container.prepend(root);
  return {
    show(message, recovery) {
      text.textContent = message;
      action.hidden = !recovery;
      action.textContent = recovery?.label || '';
      action.onclick = recovery?.run || null;
      root.hidden = false;
    },
    clear() { root.hidden = true; action.onclick = null; }
  };
}

export function persistedAttachments(attachments = []) {
  return (Array.isArray(attachments) ? attachments : []).filter((file) => file && typeof file === 'object')
    .map(({ id, name, original_name, kind, path, size, mime_type }) => ({ id, name, original_name, kind, path, size, mime_type }));
}
