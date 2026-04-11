import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRunnerLine } from '../src/live/runner.js';

test('parseRunnerLine parses json output line', () => {
  const event = parseRunnerLine('{"type":"thread.started","thread_id":"abc"}', 'stdout');

  assert.equal(event.kind, 'json');
  assert.equal(event.stream, 'stdout');
  assert.equal(event.payload.type, 'thread.started');
});

test('parseRunnerLine falls back to text line', () => {
  const event = parseRunnerLine('WARN codex: reconnecting', 'stderr');

  assert.equal(event.kind, 'text');
  assert.equal(event.stream, 'stderr');
  assert.equal(event.text, 'WARN codex: reconnecting');
});
