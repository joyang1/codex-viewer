import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildCodexExecArgs } from '../src/live/command.js';

test('buildCodexExecArgs creates codex exec command with json stream', () => {
  const args = buildCodexExecArgs({
    model: 'gpt-5.4',
    sandbox: 'workspace-write',
    profile: 'default',
    cd: '/tmp/demo',
    rawArgs: ['--skip-git-repo-check'],
    prompt: 'hello'
  });

  assert.deepEqual(args, [
    'exec',
    '--json',
    '-m',
    'gpt-5.4',
    '-s',
    'workspace-write',
    '-p',
    'default',
    '-C',
    path.resolve('/tmp/demo'),
    '--skip-git-repo-check',
    'hello'
  ]);
});

test('buildCodexExecArgs keeps base args when no options are given', () => {
  const args = buildCodexExecArgs();
  assert.deepEqual(args, ['exec', '--json']);
});
