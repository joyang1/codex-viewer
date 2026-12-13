import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveConversation, ARCHIVE_KEY, persistedAttachments } from '../public/composer-feedback.js';
import { renderToolActivity } from '../public/tool-activity.js';

test('legacy recovery saves full old conversation before any reset, retaining prior archives', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  const conversation = { turns: [{ user: 'original', assistant: 'unchanged' }], title: 'name' };
  archiveConversation(storage, '/one', conversation);
  archiveConversation(storage, '/two', conversation);
  const saved = JSON.parse(values.get(ARCHIVE_KEY));
  assert.equal(saved.length, 2);
  assert.deepEqual(saved[0].conversation, conversation);
  storage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => archiveConversation(storage, '/three', conversation), /quota/);
  assert.equal(JSON.parse(values.get(ARCHIVE_KEY)).length, 2);
  assert.deepEqual(conversation.turns, [{ user: 'original', assistant: 'unchanged' }]);
});

test('sent attachment history keeps filename/path but never persists blob previews', () => {
  const result = persistedAttachments([null, { id: 'pdf', original_name: 'original.pdf', path: '/tmp/file.pdf', preview_url: 'blob:temporary' }]);
  assert.equal(result.length, 1);
  assert.equal(result[0].original_name, 'original.pdf');
  assert.equal(result[0].path, '/tmp/file.pdf');
  assert.ok(!('preview_url' in result[0]));
});

test('tool UI shows native output and failures literally, rather than claiming file reading succeeded', () => {
  const events = [{ id: 'e1', runId: 1, stream: 'stdout', type: 'item.completed', payload: { item: { id: 'cli-item', type: 'command_execution', command: 'pdftotext <file>', status: 'failed', aggregated_output: '<unsafe> command not found', exit_code: 127 } } }];
  const html = renderToolActivity(events, 1);
  assert.match(html, /失败/);
  assert.match(html, /exit_code: 127/);
  assert.match(html, /&lt;unsafe&gt; command not found/);
  assert.match(html, /原始执行项 JSON/);
  assert.doesNotMatch(html, /<unsafe>|call_id/);
  assert.equal(renderToolActivity(events, 2), '');
});
