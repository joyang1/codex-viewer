import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectProjects, isPathInsideRoots } from '../src/live/projects.js';

async function makeTempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test('collectProjects returns root and detected child projects', async () => {
  const root = await makeTempDir('codex-viewer-test-');
  const projectA = path.join(root, 'project-a');
  const projectB = path.join(root, 'project-b');

  await fs.mkdir(projectA, { recursive: true });
  await fs.mkdir(projectB, { recursive: true });
  await fs.mkdir(path.join(projectA, '.git'), { recursive: true });
  await fs.writeFile(path.join(projectB, 'package.json'), '{"name":"project-b"}\n', 'utf8');

  const result = await collectProjects({ roots: [root] });

  assert.ok(result.items.some((item) => item.path === root));
  assert.ok(result.items.some((item) => item.path === projectA));
  assert.ok(result.items.some((item) => item.path === projectB));

  await fs.rm(root, { recursive: true, force: true });
});

test('isPathInsideRoots validates nested project paths', () => {
  const root = '/tmp/demo-root';
  assert.equal(isPathInsideRoots('/tmp/demo-root', [root]), true);
  assert.equal(isPathInsideRoots('/tmp/demo-root/sub', [root]), true);
  assert.equal(isPathInsideRoots('/tmp/other', [root]), false);
});
