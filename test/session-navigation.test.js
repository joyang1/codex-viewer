import test from 'node:test';
import assert from 'node:assert/strict';
import { projectName, renderSessionNavigation, normalizeConversationTitle, conversationTurnTitle } from '../public/session-navigation.js';

const turns = Array.from({ length: 8 }, (_, index) => ({ user: `Task ${index + 1}`, assistant: 'Done' }));

test('project labels use the directory name rather than a personal absolute path', () => {
  assert.equal(projectName('/home/developer/projects/example/'), 'example');
  assert.equal(projectName('C:\\projects\\example'), 'example');
  assert.equal(projectName('/'), '/');
  assert.equal(projectName(''), '选择项目');
});

test('compact navigation keeps recent messages discoverable instead of hiding all turns', () => {
  const { html, count, hasMore } = renderSessionNavigation({ turns });
  assert.equal(count, 8);
  assert.equal(hasMore, true);
  assert.match(html, /Task 8/);
  assert.match(html, /Task 6/);
  assert.ok(!html.includes('Task 5'));
  assert.ok(html.indexOf('Task 8') < html.indexOf('Task 7'));
  assert.equal((html.match(/data-session-turn=/g) || []).length, 3);
});

test('expanded navigation includes every retained turn and marks only the selected target', () => {
  const { html } = renderSessionNavigation({ turns, collapsed: false, selectedTurn: '4' });
  assert.equal((html.match(/data-session-turn=/g) || []).length, 8);
  assert.match(html, /data-session-turn="4" aria-current="true"/);
  assert.equal((html.match(/aria-current="true"/g) || []).length, 1);
});

test('pending tasks and compacted memory have distinct navigation targets', () => {
  const input = { turns: turns.slice(0, 2), pendingTurn: { user: 'Running' }, compactedSummary: 'Memory', collapsed: false };
  const before = JSON.stringify(input);
  const { html, hasMore } = renderSessionNavigation(input);
  assert.match(html, /data-session-turn="pending"/);
  assert.match(html, /data-session-turn="memory"/);
  assert.equal(hasMore, false);
  assert.equal(JSON.stringify(input), before);
});

test('empty sessions do not invent a thread or clickable placeholder', () => {
  const { html, count, hasMore } = renderSessionNavigation();
  assert.equal(count, 0);
  assert.equal(hasMore, false);
  assert.ok(!html.includes('<button'));
  assert.match(html, /session-empty/);
});

test('message text is escaped in navigation labels and tooltips', () => {
  const { html } = renderSessionNavigation({ turns: [{ user: '<img src=x onerror=alert(1)> " onclick="bad' }] });
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes(' onclick="bad'));
  assert.match(html, /&lt;img/);
  assert.match(html, /data-session-turn="1"/);
});

test('renamed entries preserve original messages and expose separate rename buttons', () => {
  const turn = { user: 'Original prompt', assistant: 'Original answer', title: 'Calculator' };
  const original = JSON.stringify(turn);
  const { html } = renderSessionNavigation({ turns: [turn], pendingTurn: { user: 'Running' }, compactedSummary: 'Summary' });
  assert.match(html, /Calculator/);
  assert.ok(!html.includes('Original prompt'));
  assert.match(html, /data-rename-turn="1" aria-label="重命名第 1 轮"/);
  assert.equal((html.match(/data-rename-turn=/g) || []).length, 1);
  assert.equal(JSON.stringify(turn), original);
  assert.equal(conversationTurnTitle({ ...turn, title: '  ' }), 'Original prompt');
});

test('titles are bounded, normalized and safely escaped', () => {
  assert.equal(normalizeConversationTitle('  one\n two  '), 'one two');
  assert.equal(normalizeConversationTitle('x'.repeat(100)).length, 80);
  assert.equal(normalizeConversationTitle(null), '');
  const { html } = renderSessionNavigation({ turns: [{ user: 'Original', title: '"><img src=x onerror=alert(1)>' }] });
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img/);
});
