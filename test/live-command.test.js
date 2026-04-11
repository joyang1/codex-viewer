import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildCodexExecArgs, isLikelyTaskText } from '../src/live/command.js';

test('buildCodexExecArgs builds expected args', () => {
  const args = buildCodexExecArgs({
    prompt: 'hello',
    model: 'gpt-5.3-codex',
    sandbox: 'workspace-write',
    profile: 'default',
    cd: '/tmp/demo',
    skipGitRepoCheck: true,
    rawArgs: ['--dangerously-bypass-approvals-and-sandbox']
  });

  assert.deepEqual(args, [
    'exec',
    '--json',
    '-m',
    'gpt-5.3-codex',
    '-s',
    'workspace-write',
    '-p',
    'default',
    '-C',
    path.resolve('/tmp/demo'),
    '--skip-git-repo-check',
    '--dangerously-bypass-approvals-and-sandbox',
    'hello'
  ]);
});

test('buildCodexExecArgs keeps minimal args', () => {
  assert.deepEqual(buildCodexExecArgs(), ['exec', '--json']);
});

test('isLikelyTaskText detects natural-language prompts', () => {
  assert.equal(isLikelyTaskText('写一个java二分类排序算法'), true);
  assert.equal(isLikelyTaskText('write a java binary classification ranking algorithm'), true);
});

test('isLikelyTaskText leaves shell commands untouched', () => {
  assert.equal(isLikelyTaskText('npm test'), false);
  assert.equal(isLikelyTaskText('codex exec --json "hello"'), false);
  assert.equal(isLikelyTaskText('./my-script.sh'), false);
});
