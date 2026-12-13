import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationFailure } from '../public/conversation-outcome.js';
import { TerminalSession } from '../src/live/terminal-session.js';

test('terminal failure captures bounded plain diagnostics, not JSON replies, and keeps successful exits clean', () => {
  const session = new TerminalSession();
  session.emitOutput('Reading prompt from stdin...\n', 'stderr');
  session.emitOutput('No prompt provided via stdin.\n', 'stderr');
  session.finishRun(0, { exitCode: 1 });
  assert.match(session.getStatus().error, /No prompt provided via stdin/);
  assert.equal(session.getStatus().state, 'failed');
  const jsonOnly = new TerminalSession();
  jsonOnly.emitOutput('{"type":"item.completed","text":"private reply"}\n');
  jsonOnly.finishRun(0, { exitCode: 2 });
  assert.equal(jsonOnly.getStatus().error, 'Process exited with code 2.');
  const ok = new TerminalSession();
  ok.emitOutput('warning\n', 'stderr'); ok.finishRun(0, { exitCode: 0 });
  assert.equal(ok.getStatus().error, null);
  const long = new TerminalSession(); long.emitOutput('x'.repeat(20000), 'stderr'); long.finishRun(0, { exitCode: 1 });
  assert.equal(long.getStatus().error.length, 4096);
});

test('failed outcomes remain separate from assistant text and stay run-scoped', () => {
  const events = [{ runId: 1, category: 'error', type: 'session.failed', payload: { error: 'No prompt', exit_code: 1 } }];
  assert.deepEqual(conversationFailure(events, 1), { message: 'No prompt', exit_code: 1 });
  assert.equal(conversationFailure(events, 2), null);
  assert.deepEqual(conversationFailure(events, 2, { state: 'failed', exitCode: 1 }), { message: 'Codex exited with code 1.', exit_code: 1 });
  assert.equal(conversationFailure([], 2, { state: 'exited', exitCode: 0 }), null);
  assert.equal(conversationFailure([{ runId: 1, category: 'error', type: 'model.response.error', payload: { error: 'temporary retry' } }], 1), null);
  assert.equal(conversationFailure([], 2, { state: 'exited', exitCode: null, signal: 'SIGTERM' }), null);
});
