import { nativeThreadId } from './native-session.js';
import { t } from './i18n.js';

const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const set = (target, key, value) => Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });

export function newConversationId() {
  return globalThis.crypto?.randomUUID?.() || `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function hasConversationContent(value) {
  return Boolean(value && (value.native_thread_id || value.title || value.turns?.length || value.compacted_summary || value.pending_turn || value.pendingTurn));
}

function fingerprint(value) {
  return JSON.stringify([value.native_thread_id || null, value.title || '', value.turns || [], value.compacted_summary || '', value.pending_turn || value.pendingTurn || null]);
}

export function updateWorkspaceConversation(entry, conversation, updatedAt = new Date().toISOString()) {
  const sessions = (entry?.sessions || []).slice();
  if (hasConversationContent(conversation)) {
    const id = conversation.viewer_session_id;
    if (!id) throw new Error('Missing viewer session ID');
    const index = sessions.findIndex((session) => session.id === id);
    const previous = sessions[index];
    const unchanged = previous && fingerprint(previous.conversation) === fingerprint(conversation);
    const record = { ...previous, id, conversation, updated_at: unchanged ? previous.updated_at : updatedAt };
    if (index < 0) sessions.push(record);
    else sessions[index] = record;
  }
  return { ...entry, conversation, sessions, updated_at: updatedAt };
}

export function upgradeConversationStore(store, archives = [], normalize = (value) => value) {
  if (!object(store) || (store.workspaces != null && !object(store.workspaces)) || !Array.isArray(archives)) throw new Error('Invalid conversation storage');
  // Keep the old active snapshot and archive key intact; add navigable sessions.
  const result = JSON.parse(JSON.stringify({ ...store, workspaces: store.workspaces || {} }));
  for (const [key, value] of Object.entries(result.workspaces)) {
    if (!object(value) || (value.sessions != null && !Array.isArray(value.sessions))) throw new Error('Invalid workspace history');
    const snapshot = Object.hasOwn(value, 'conversation') ? value.conversation : value;
    let entry = { ...value, sessions: value.sessions || [] };
    if (entry.sessions.some((session) => !object(session) || typeof session.id !== 'string' || !object(session.conversation))) throw new Error('Invalid saved conversation');
    if (hasConversationContent(snapshot)) {
      const conversation = { ...snapshot, viewer_session_id: snapshot.viewer_session_id || (nativeThreadId(snapshot) ? `native:${nativeThreadId(snapshot)}` : 'legacy-current') };
      entry = updateWorkspaceConversation(entry, conversation, value.updated_at || '');
    }
    set(result.workspaces, key, entry);
  }
  for (const [index, archive] of archives.entries()) {
    if (!object(archive) || typeof archive.workspace !== 'string' || !object(archive.conversation)) throw new Error('Invalid archived conversation');
    if (!hasConversationContent(archive.conversation)) continue;
    const key = Object.keys(result.workspaces).find((key) => normalize(key) === normalize(archive.workspace)) || normalize(archive.workspace) || '__default__';
    const entry = Object.hasOwn(result.workspaces, key) ? result.workspaces[key] : { conversation: null, sessions: [] };
    if (entry.sessions.some((record) => record.archive_indices?.includes(index))) continue;
    const same = entry.sessions.find((record) => fingerprint(record.conversation) === fingerprint(archive.conversation));
    if (same) same.archive_indices = [...(same.archive_indices || []), index];
    else {
      const id = `archive:${index}`;
      entry.sessions.push({ id, conversation: { ...archive.conversation, viewer_session_id: id }, updated_at: archive.saved_at || '', archive_indices: [index] });
    }
    set(result.workspaces, key, entry);
  }
  return result;
}

export function historyRecords(entry) {
  return (entry?.sessions || []).slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

export function renderConversationHistory(records, { activeId, busy = false } = {}) {
  if (!records.length) return `<p class="history-empty">${escape(t('history.empty'))}</p>`;
  const icon = '<svg class="sidebar-icon" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 3.5h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H8l-5 3v-13a1 1 0 0 1 1-1z"/></svg>';
  return records.map(({ id, conversation }) => {
    const turns = conversation.turns || [];
    const first = turns[0];
    const pending = conversation.pending_turn || conversation.pendingTurn;
    const title = conversation.title || first?.user || first?.attachments?.[0]?.original_name || pending?.user || t('history.untitled');
    const active = id === activeId;
    const status = active ? t('history.current') : nativeThreadId(conversation) ? t('history.resumable') : t('history.readOnly');
    return `<button type="button" class="history-session" data-history-session="${escape(id)}" aria-current="${active}" ${busy && !active ? 'disabled' : ''} title="${escape(busy ? t('history.busy') : title)}">${icon}<span class="history-session-text"><span class="history-session-title">${escape(String(title).replace(/\s+/g, ' ').slice(0, 160))}</span><small>${escape(t('session.turns', { count: turns.length }))} · ${escape(status)}</small></span></button>`;
  }).join('');
}
