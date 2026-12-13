import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeLocalModels, readLocalModels } from '../src/live/local-models.js';
import { startServer, buildStartCommand } from '../src/live-server.js';
import { contextWindowState } from '../public/context-window.js';

test('local model catalog preserves local order and excludes hidden or duplicate entries', () => {
  assert.deepEqual(normalizeLocalModels({ models: [
    { slug: 'hidden', visibility: 'hide', priority: 0 },
    { slug: 'second', visibility: 'list', priority: 2 },
    { slug: 'first', display_name: 'Local First', visibility: 'list', priority: 1 },
    { slug: 'first', visibility: 'list', priority: 3 }, null
  ] }), [{ value: 'first', label: 'Local First' }, { value: 'second', label: 'second' }]);
  assert.deepEqual(normalizeLocalModels(null), []);
});

test('model catalog caps the configured window before estimating usable tokens', () => {
  const models = normalizeLocalModels({ models: [
    { slug: 'large', visibility: 'list', context_window: 272000, max_context_window: 872000, effective_context_window_percent: 95 },
    { slug: 'small', visibility: 'list', context_window: 64000, max_context_window: 128000, effective_context_window_percent: 90 },
    { slug: 'uncapped', visibility: 'list', context_window: 272000 }
  ] }, { model_context_window: 500000 });
  assert.equal(contextWindowState([], {model: 'large', models}).limit, 475000);
  assert.equal(contextWindowState([], {model: 'small', models}).limit, 115200);
  assert.equal(contextWindowState([], {model: 'uncapped', models}).limit, 500000);
});

test('model endpoint rereads local files and reports absent caches without invented models', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viewer-models-'));
  const configPath = path.join(root, 'config.toml');
  const modelsCachePath = path.join(root, 'models_cache.json');
  await fs.writeFile(configPath, 'model = "local-a"\n');
  const app = await startServer({ port: 0, options: { proxy: false, configPath, modelsCachePath } });
  t.after(async () => {
    app.closeSockets();
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${app.server.address().port}/api/models`;
  const first = await fetch(url).then((r) => r.json());
  assert.equal(first.available, false);
  assert.equal(first.defaults.model, 'local-a');
  assert.deepEqual(first.models, []);
  await fs.writeFile(configPath, 'model = "local-b"\n');
  await fs.writeFile(modelsCachePath, JSON.stringify({ models: [{slug:'local-b', visibility:'list', context_window:272000, max_context_window:872000, effective_context_window_percent:95}] }));
  const second = await fetch(url).then((r) => r.json());
  assert.equal(second.defaults.model, 'local-b');
  assert.equal(second.models[0].value, 'local-b');
  assert.equal(second.models[0].context_window, 272000);
  await fs.writeFile(configPath, 'model_context_window = 500_000 # nominal\n[profiles.other]\nmodel_context_window = 100000\n');
  const configured = await fetch(url).then(r => r.json());
  assert.equal(configured.defaults.model_context_window, 500000);
  assert.equal(configured.models[0].context_window, 500000);
  assert.equal(contextWindowState([], {model: 'local-b', models: configured.models}).limit, 475000);
  await fs.writeFile(modelsCachePath, 'invalid-json');
  assert.equal((await readLocalModels(modelsCachePath)).available, false);
  assert.doesNotMatch(buildStartCommand({ task: 'hello' }, 'codex'), / -m /);
});
