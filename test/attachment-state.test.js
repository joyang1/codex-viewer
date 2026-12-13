import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAttachmentBatch, attachmentSubmissionError, attachmentTypeLabel, attachmentDeliveryLabel } from '../public/attachment-state.js';

test('a later upload batch maps by local ID, not the entire attachment list index', () => {
  const first = { id: 'server-first', path: '/tmp/first.pdf', status: 'ready' };
  const pending = [{ id: 'local-second', status: 'uploading' }, { id: 'local-third', status: 'uploading' }];
  const result = mergeAttachmentBatch([first, ...pending], pending, [{ id: 'second', path: '/tmp/second.pdf' }, { id: 'third', path: '/tmp/third.pdf' }]);
  assert.equal(result[0], first);
  assert.deepEqual(result.map((entry) => entry.path), ['/tmp/first.pdf', '/tmp/second.pdf', '/tmp/third.pdf']);
  assert.equal(attachmentSubmissionError(result), '');
});

test('out-of-order batches, removed files, previews and missing responses are handled', () => {
  const a = { id: 'a', status: 'uploading', preview_url: 'blob:preview' };
  const b = { id: 'b', status: 'uploading' };
  const one = mergeAttachmentBatch([a, b], [b], [{ id: 'uploaded-b', path: '/b.pdf' }]);
  assert.match(attachmentSubmissionError(one), /仍在上传/);
  const two = mergeAttachmentBatch(one, [a], [{ id: 'uploaded-a', path: '/a.png' }]);
  assert.equal(two[0].preview_url, 'blob:preview');
  assert.equal(attachmentSubmissionError(two), '');
  assert.deepEqual(mergeAttachmentBatch([], [a], [{ path: '/a.png' }]), []);
  const missing = mergeAttachmentBatch([a], [a], []);
  assert.equal(missing[0].status, 'error');
  assert.match(attachmentSubmissionError(missing), /本次未发送/);
  assert.match(attachmentSubmissionError([{ status: 'ready' }]), /本次未发送/);
});

test('PDF label distinguishes local storage from successful model reading', () => {
  assert.equal(attachmentTypeLabel({ original_name: '中文.PDF' }), 'PDF');
  assert.equal(attachmentTypeLabel({ mime_type: 'application/pdf' }), 'PDF');
  assert.equal(attachmentDeliveryLabel({ kind: 'file', status: 'ready' }), '已添加到当前输入');
  assert.equal(attachmentDeliveryLabel({ kind: 'image', status: 'ready' }), '已添加到当前输入');
});
