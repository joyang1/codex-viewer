import test from 'node:test';
import assert from 'node:assert/strict';
import { needsInteractiveCodexTty } from '../src/live/terminal-session.js';

test('needsInteractiveCodexTty detects bare interactive codex', () => {
  assert.equal(needsInteractiveCodexTty('codex'), true);
  assert.equal(needsInteractiveCodexTty('/usr/local/bin/codex -m gpt-5.3-codex'), true);
});

test('needsInteractiveCodexTty allows non-interactive codex commands', () => {
  assert.equal(needsInteractiveCodexTty('codex exec "fix bug"'), false);
  assert.equal(needsInteractiveCodexTty('codex --help'), false);
  assert.equal(needsInteractiveCodexTty('codex completion zsh'), false);
});

test('needsInteractiveCodexTty ignores non-codex commands', () => {
  assert.equal(needsInteractiveCodexTty('npm test'), false);
});
