import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildMirrorWorkspacePath,
  buildInteractiveCommand,
  buildSpawnSpec,
  detectCodexDesktopWorkspaceBlocker,
  ensureAsciiWorkspacePath,
  inspectWorkspace,
  mirrorWorkspace
} from '../src/live/terminal-session.js';

test('buildInteractiveCommand keeps codex default', () => {
  assert.equal(buildInteractiveCommand({ command: 'codex', codexBin: 'codex' }), 'codex');
  assert.equal(buildInteractiveCommand({ command: '', codexBin: '/usr/local/bin/codex' }), '/usr/local/bin/codex');
});

test('buildInteractiveCommand accepts custom command', () => {
  assert.equal(buildInteractiveCommand({ command: 'codex --help', codexBin: 'codex' }), 'codex --help');
});

test('buildSpawnSpec returns shell command spec', () => {
  const spec = buildSpawnSpec({ command: 'codex --help', cwd: '/tmp/demo' });

  assert.equal(spec.file, process.env.SHELL || '/bin/zsh');
  assert.deepEqual(spec.args, ['-lc', 'codex --help']);
  assert.equal(spec.cwd, path.resolve('/tmp/demo'));
});

test('ensureAsciiWorkspacePath keeps ascii cwd unchanged', () => {
  const result = ensureAsciiWorkspacePath('/tmp/codex-viewer-demo');

  assert.equal(result.cwd, path.resolve('/tmp/codex-viewer-demo'));
  assert.equal(result.effectiveCwd, path.resolve('/tmp/codex-viewer-demo'));
  assert.equal(result.aliased, false);
  assert.equal(result.aliasPath, null);
});

test('ensureAsciiWorkspacePath creates ascii alias for non-ascii cwd', () => {
  const result = ensureAsciiWorkspacePath('/tmp/全栈-demo');

  assert.equal(result.cwd, path.resolve('/tmp/全栈-demo'));
  assert.equal(result.aliased, true);
  assert.ok(result.aliasPath.startsWith(path.join(os.tmpdir(), 'codex-viewer-workspaces')));
  assert.equal(result.effectiveCwd, result.aliasPath);
});

test('detectCodexDesktopWorkspaceBlocker ignores ascii workspaces', () => {
  assert.equal(detectCodexDesktopWorkspaceBlocker('/tmp/codex-viewer-demo'), null);
});

test('detectCodexDesktopWorkspaceBlocker blocks non-ascii workspaces', () => {
  const result = detectCodexDesktopWorkspaceBlocker('/tmp/全栈-demo');

  assert.match(result, /non-ASCII workspace path/i);
  assert.match(result, /\/tmp\/全栈-demo/);
  assert.match(result, /Move or copy the project to an ASCII-only path/i);
});

test('inspectWorkspace reports existing non-ascii workspaces as blocked', async () => {
  const sourceRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'codex-viewer-src-'));
  const source = path.join(sourceRoot, '项目-demo');
  await fs.promises.mkdir(source, { recursive: true });

  try {
    const result = inspectWorkspace(source);

    assert.equal(result.cwd, path.resolve(source));
    assert.equal(result.asciiOnly, false);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'non-ascii');
    assert.equal(result.mirrorRecommended, true);
    assert.match(result.blocker, /non-ASCII workspace path/i);
  } finally {
    await fs.promises.rm(sourceRoot, { recursive: true, force: true });
  }
});

test('buildMirrorWorkspacePath returns ascii mirror path', () => {
  const result = buildMirrorWorkspacePath('/tmp/全栈-demo');

  assert.equal(/[^\x00-\x7F]/.test(result), false);
  assert.ok(result.startsWith(path.join(os.tmpdir(), 'codex-viewer-mirrors')));
});

test('mirrorWorkspace copies files into ascii mirror path', async () => {
  const sourceRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'codex-viewer-src-'));
  const mirrorRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'codex-viewer-mirror-'));
  const source = path.join(sourceRoot, '项目-demo');

  await fs.promises.mkdir(source, { recursive: true });
  await fs.promises.writeFile(path.join(source, 'README.md'), '# hello\n');
  await fs.promises.writeFile(path.join(source, 'package.json'), '{"name":"demo"}\n');

  try {
    const result = await mirrorWorkspace(source, { root: mirrorRoot });
    const copiedReadme = await fs.promises.readFile(path.join(result.path, 'README.md'), 'utf8');
    const marker = JSON.parse(await fs.promises.readFile(result.markerPath, 'utf8'));

    assert.equal(result.created, true);
    assert.equal(result.reused, false);
    assert.equal(/[^\x00-\x7F]/.test(result.path), false);
    assert.equal(copiedReadme, '# hello\n');
    assert.equal(marker.source, path.resolve(source));
    assert.equal(result.workspace.ok, true);
    assert.equal(result.workspace.asciiOnly, true);
  } finally {
    await fs.promises.rm(sourceRoot, { recursive: true, force: true });
    await fs.promises.rm(mirrorRoot, { recursive: true, force: true });
  }
});

test('mirrorWorkspace reuses existing mirror path on repeated calls', async () => {
  const sourceRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'codex-viewer-src-'));
  const mirrorRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'codex-viewer-mirror-'));
  const source = path.join(sourceRoot, '项目-demo');

  await fs.promises.mkdir(source, { recursive: true });
  await fs.promises.writeFile(path.join(source, 'README.md'), 'hello\n');

  try {
    const first = await mirrorWorkspace(source, { root: mirrorRoot });
    const second = await mirrorWorkspace(source, { root: mirrorRoot });

    assert.equal(first.path, second.path);
    assert.equal(second.created, false);
    assert.equal(second.reused, true);
  } finally {
    await fs.promises.rm(sourceRoot, { recursive: true, force: true });
    await fs.promises.rm(mirrorRoot, { recursive: true, force: true });
  }
});
