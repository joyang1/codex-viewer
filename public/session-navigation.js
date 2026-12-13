const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function normalizeConversationTitle(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
}

export function conversationTurnTitle(turn) {
  return normalizeConversationTitle(turn?.title) || String(turn?.user || turn?.assistant || '').trim().replace(/\s+/g, ' ').slice(0, 160) || '无文本消息';
}

export function projectName(path) {
  const normalized = String(path || '').trim().replaceAll('\\', '/');
  return normalized.split('/').filter(Boolean).at(-1) || (normalized.startsWith('/') ? '/' : '选择项目');
}

export function renderSessionNavigation({ turns = [], pendingTurn = null, compactedSummary = '', collapsed = true, selectedTurn = null } = {}) {
  const entries = turns.map((turn, index) => ({
    id: String(index + 1),
    label: conversationTurnTitle(turn),
    marker: String(index + 1).padStart(2, '0'),
    description: `定位第 ${index + 1} 轮消息`,
  })).reverse();
  const visible = collapsed ? entries.slice(0, 3) : entries;
  if (pendingTurn) visible.unshift({ id: 'pending', marker: '...', label: pendingTurn.kind === 'compact' ? '正在压缩上下文' : String(pendingTurn.user || '正在执行').replace(/\s+/g, ' '), description: '定位正在执行的任务' });
  if (compactedSummary) visible.push({ id: 'memory', marker: '#', label: '压缩摘要', description: '查看已保留的上下文摘要' });
  const html = visible.map((entry) => `<div class="session-turn-row"><button type="button" class="session-turn-link" data-session-turn="${entry.id}" aria-current="${entry.id === selectedTurn ? 'true' : 'false'}" title="${escape(entry.description)} · ${escape(entry.label.slice(0, 160))}"><span class="session-turn-index" aria-hidden="true">${entry.marker}</span><span class="session-turn-title">${escape(entry.label.slice(0, 160))}</span>${entry.id === 'pending' ? '<span class="session-pending-dot" aria-label="执行中"></span>' : ''}</button>${/^\d+$/.test(entry.id) ? `<button type="button" class="session-rename" data-rename-turn="${entry.id}" aria-label="重命名第 ${entry.id} 轮" title="重命名"><svg class="sidebar-icon" aria-hidden="true" viewBox="0 0 20 20"><path d="m12.5 3.5 4 4M3 17l4-1 10-10-3-3L4 13z"/></svg></button>` : ''}</div>`).join('');
  return {
    html: html || '<p class="session-empty">运行任务后，在这里定位每一轮消息。</p>',
    count: turns.length,
    hasMore: turns.length > 3,
  };
}
