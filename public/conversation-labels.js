import { t } from './i18n.js';
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const svg = (content) => `<svg class="message-icon" aria-hidden="true" focusable="false" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`;
const userIcon = svg('<circle cx="10" cy="6" r="3"/><path d="M4 17v-1a6 6 0 0 1 12 0v1"/>');
const modelIcon = svg('<rect x="5" y="5" width="10" height="10" rx="2"/><rect x="8" y="8" width="4" height="4" rx=".5"/><path d="M8 2v3m4-3v3M8 15v3m4-3v3M2 8h3m-3 4h3m10-4h3m-3 4h3"/>');

export function renderRoleLabel(role, model) {
  if (role === 'user') {
    return `<span class="message-user-label" role="img" aria-label="${t('role.user')}" title="${t('role.user')}">${userIcon}</span>`;
  }
  if (role === 'assistant') {
    const label = String(model ?? '').trim() || t('model.unknown');
    return `<span class="conversation-model-label" title="${escape(label)}"><span class="message-icon message-icon-codex" aria-hidden="true"></span><span class="model-label-text">${escape(label)}</span></span>`;
  }
  return `<span>${escape(role)}</span>`;
}

export function renderModelLabel(model) {
  const text = String(model ?? '').trim();
  if (!text) return '';
  return `<span class="conversation-model-label" title="${escape(text)}">${modelIcon}<span class="model-label-text">${escape(text)}</span></span>`;
}
