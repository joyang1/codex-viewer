import test from 'node:test';
import assert from 'node:assert/strict';
import { upgradeConversationStore, updateWorkspaceConversation, historyRecords, renderConversationHistory } from '../public/conversation-history.js';
import { nativeTaskPayload } from '../public/native-session.js';
import { setLocale } from '../public/i18n.js';

const nativeId = '01234567-89ab-cdef-0123-456789abcdef';
const chat = (user, extra = {}) => ({ turns: [{ user, assistant: 'Original response', tools: [{ call: 'read original file', response: 'literal result' }] }], ...extra });

test('migration restores old current chat and archives without modifying either source', () => {
  const original = { workspaces: { '/project': { conversation: chat('current'), updated_at: '2026-12-13' } } };
  const archives = [{ workspace: '/project', saved_at: '2026-12-12', conversation: chat('old') }];
  const before = JSON.stringify([original, archives]);
  const upgraded = upgradeConversationStore(original, archives);
  const records = historyRecords(upgraded.workspaces['/project']);
  assert.equal(records.length, 2);
  assert.equal(upgraded.workspaces['/project'].conversation.turns[0].user, 'current');
  assert.equal(records[1].conversation.turns[0].user, 'old');
  assert.equal(JSON.stringify([original, archives]), before);
  assert.equal(historyRecords(upgradeConversationStore(upgraded, archives).workspaces['/project']).length, 2);
});

test('identical archived copies are deduplicated while distinct legacy conversations survive', () => {
  const original = { workspaces: { '/project': { conversation: chat('current') } } };
  const archives = [chat('current'), chat('old'), chat('old')].map(conversation => ({ workspace: '/project', conversation }));
  const result = upgradeConversationStore(original, archives);
  assert.equal(result.workspaces['/project'].sessions.length, 2);
  const renamed = result.workspaces['/project'].sessions.find(r => r.conversation.turns[0].user === 'old');
  renamed.conversation.title = 'Renamed archive';
  assert.equal(upgradeConversationStore(result, archives).workspaces['/project'].sessions.length, 2);
});

test('new chats keep old sessions and repeated empty starts do not add empty history', () => {
  let entry = upgradeConversationStore({ workspaces: { '/project': { conversation: chat('old') } } }).workspaces['/project'];
  entry = updateWorkspaceConversation(entry, { viewer_session_id: 'new', turns: [] });
  assert.equal(entry.sessions.length, 1);
  assert.equal(entry.conversation.viewer_session_id, 'new');
  entry = updateWorkspaceConversation(entry, chat('new task', { viewer_session_id: 'new' }));
  entry = updateWorkspaceConversation(entry, chat('new task', { viewer_session_id: 'new', native_thread_id: nativeId }));
  assert.equal(entry.sessions.length, 2);
  assert.equal(entry.sessions.find(r => r.id === 'new').conversation.native_thread_id, nativeId);
  entry = updateWorkspaceConversation(entry, { viewer_session_id: 'empty-next', turns: [] });
  const reloaded = upgradeConversationStore({ workspaces: { '/project': entry } }).workspaces['/project'];
  assert.equal(reloaded.sessions.length, 2);
  assert.equal(reloaded.conversation.viewer_session_id, 'empty-next');
});

test('migration keeps projects separate and recognizes normalized temporary-directory aliases', () => {
  const normalize = key => key.replace(/^\/private\/var\//, '/var/').replace(/\/$/, '');
  const store = upgradeConversationStore({ workspaces: { '/var/a': { conversation: chat('a') }, '/b': { conversation: chat('b') } } },
    [{ workspace: '/private/var/a/', conversation: chat('archived a') }], normalize);
  assert.equal(store.workspaces['/var/a'].sessions.length, 2);
  assert.equal(store.workspaces['/b'].sessions.length, 1);
  assert.equal(Object.keys(store.workspaces).length, 2);
});

test('archive-only history can be browsed without silently activating or sending it', () => {
  const entry = upgradeConversationStore({}, [{ workspace: '/project', conversation: chat('archived only') }]).workspaces['/project'];
  assert.equal(entry.conversation, null);
  assert.equal(entry.sessions.length, 1);
  assert.throws(() => nativeTaskPayload({ task: 'continue', conversation: entry.sessions[0].conversation }), /没有原生/);
  const native = chat('native', { native_thread_id: nativeId });
  const payload = nativeTaskPayload({ task: 'new input', conversation: native });
  assert.equal(payload.thread_id, nativeId);
  assert.equal(payload.task, 'new input');
  assert.ok(!('conversation' in payload));
});

test('malformed history fails closed rather than silently deleting old entries', () => {
  for (const input of [null, [], { workspaces: [] }, { workspaces: { '/p': null } }, { workspaces: { '/p': { sessions: [{}] } } }]) {
    assert.throws(() => upgradeConversationStore(input));
  }
  assert.throws(() => upgradeConversationStore({}, {}));
  assert.throws(() => upgradeConversationStore({}, [{ workspace: '/p', conversation: null }]));
});

test('history labels are escaped, distinguish legacy from native, and block switching during a run', () => {
  const records = [{ id: 'old"<>', conversation: chat('<img onerror=alert(1)>') }, { id: 'native', conversation: chat('发送', { native_thread_id: nativeId }) }];
  const html = renderConversationHistory(records, { activeId: 'native', busy: true });
  assert.doesNotMatch(html, /<img|data-history-session="old"<>/);
  assert.match(html, /旧记录 · 只读/);
  assert.match(html, /aria-current="false" disabled/);
  assert.match(html, /aria-current="true"/);
  assert.doesNotMatch(html, /aria-current="true" disabled/);
  try {
    setLocale('en');
    const english = renderConversationHistory(records);
    assert.match(english, /Can resume/);
    assert.match(english, /Legacy · read-only/);
    assert.match(english, /发送/);
  } finally { setLocale('zh-CN'); }
});
