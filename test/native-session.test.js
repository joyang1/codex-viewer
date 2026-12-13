import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeTaskPayload, needsNativeSession, nativeThreadId } from '../public/native-session.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { renderContextWorkbench } from '../public/context-workbench.js';

const id = '01234567-89ab-cdef-0123-456789abcdef';

test('new tasks and resumed tasks never send display history to the runner', () => {
  assert.equal(nativeTaskPayload({ task: 'First', conversation: { turns: [] } }).thread_id, undefined);
  const payload = nativeTaskPayload({ task: 'Next', conversation: { native_thread_id: id, turns: [{ user: 'secret old prompt', assistant: 'old answer' }], compacted_summary: 'old summary' } });
  assert.equal(payload.thread_id, id);
  assert.equal(payload.task, 'Next');
  assert.ok(!JSON.stringify(payload).includes('secret old prompt'));
  assert.ok(!('conversation' in payload));
  assert.equal(nativeThreadId({ native_thread_id: '--last' }), null);
});

test('legacy local history is view-only instead of silently replayed or discarded', () => {
  const conversation = { title: 'Saved history', turns: [{ user: 'old' }] };
  const before = JSON.stringify(conversation);
  assert.ok(needsNativeSession(conversation));
  assert.throws(() => nativeTaskPayload({ task: 'Next', conversation }), /原生 Codex 会话 ID/);
  assert.equal(JSON.stringify(conversation), before);
});

test('legacy captured requests are labeled without rewriting their actual contents', () => {
  const body = { input: [{ role: 'user', content: 'Continue this Codex conversation.' }] };
  const events = [
    { id: 'session', runId: 1, type: 'session.request', payload: { conversation: { turns: [] }, resolved_task: body.input[0].content } },
    { id: 'request', runId: 1, type: 'model.request', payload: { request_body: body } },
  ];
  const context = inspectRequestContext(events, 'request');
  assert.ok(context.legacyReplay);
  assert.deepEqual(context.body, body);
  assert.match(renderContextWorkbench(context).html, /旧版 viewer 拼接/);
  assert.equal(inspectRequestContext(events.slice(1), 'request').legacyReplay, false);
});
