import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contextWindowState, formatTokenCount } from '../public/context-window.js';
import { createNativeContextReader, extractContextMetadata } from '../src/live/native-context.js';
import { normalizeLocalModels } from '../src/live/local-models.js';

const thread = '01234567-89ab-cdef-0123-456789abcdef';
const token = (used = 20436) => ({ type: 'event_msg', timestamp: '2026-12-12T12:00:00Z', payload: { type: 'token_count', info: { model_context_window: 475000, total_token_usage: { total_tokens: 97205 }, last_token_usage: { total_tokens: used, input_tokens: used - 15, output_tokens: 15, cached_input_tokens: 10000 } } } });
const lines = (items) => items.map(JSON.stringify);

test('a delayed rollout from the preceding turn cannot supply the new turn usage', () => {
  const previous = { type: 'turn_context', payload: { turn_id: 'a' } };
  const current = { type: 'turn_context', payload: { turn_id: 'b' } };
  assert.equal(extractContextMetadata(lines([previous, token(), current]), thread, 'b'), null);
  assert.equal(extractContextMetadata(lines([previous, token(), current, token(12)]), thread, 'b').used_tokens, 12);
});

test('native metadata uses latest context usage, not session totals or unrelated text', () => {
  const result = extractContextMetadata(lines([{ type: 'turn_context', payload: { model: 'local-model', secret: 'never export' } }, token(19000), token(), { type: 'message', content: 'not metadata' }]), thread);
  assert.equal(result.used_tokens, 20436);
  assert.equal(result.context_window, 475000);
  assert.equal(result.model, 'local-model');
  assert.doesNotMatch(JSON.stringify(result), /never export|97205|not metadata/);
  assert.equal(extractContextMetadata(['broken', JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 100 } } } })], thread), null);
});

test('rollout reader validates thread identity, skips symlinks and partial writes', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-context-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, `rollout-${thread}.jsonl`);
  const data = [{ type: 'session_meta', payload: { id: thread } }, token()];
  await fs.writeFile(file, `${lines(data).join('\n')}\n{"type":`);
  const read = createNativeContextReader(root);
  assert.equal((await read(thread)).used_tokens, 20436);
  assert.equal(await read('../bad'), null);
  await fs.writeFile(file, `${lines([{ type: 'session_meta', payload: { id: 'wrong-thread' } }, token()]).join('\n')}\n`);
  assert.equal(await read(thread), null);
  await fs.rename(file, path.join(root, 'other.jsonl'));
  await fs.symlink(path.join(root, 'other.jsonl'), file);
  assert.equal(await createNativeContextReader(root)(thread), null);
});

test('window estimates use each model’s effective percentage, not the catalog maximum', () => {
  const models = normalizeLocalModels({ models: [
    { slug: 'a', visibility: 'list', context_window: 272000, max_context_window: 872000, effective_context_window_percent: 95 },
    { slug: 'b', visibility: 'list', context_window: 500000, effective_context_window_percent: 95 },
    { slug: 'c', visibility: 'list', context_window: 4097, effective_context_window_percent: 80 },
    { slug: 'd', visibility: 'list', context_window: 500000, effective_context_window_percent: 101 }
  ] });
  const windowFor = model => contextWindowState([], { models, model });
  assert.equal(models[0].context_window, 272000);
  assert.equal(windowFor('a').limit, 258400);
  assert.equal(windowFor('b').limit, 475000);
  assert.equal(windowFor('c').limit, 3277);
  assert.equal(windowFor('d').limit, 500000);
  assert.equal(windowFor('missing').limit, null);
  const native = { type: 'native.context', payload: { thread_id: thread, model: 'a', used_tokens: 200, context_window: 475000 } };
  const actual = contextWindowState([native], { threadId: thread, model: 'a', models });
  assert.equal(actual.limit, 475000);
  assert.equal(actual.nominal, undefined);
});

test('window indicator prefers native snapshots and ignores cumulative turn totals', () => {
  const events = [{ type: 'turn.completed', runId: 1, payload: { usage: { input_tokens: 999999 } } },
    { id: 'native', type: 'native.context', payload: { thread_id: thread, used_tokens: 20436, context_window: 475000, model: 'actual-model' } }];
  const current = contextWindowState(events, { threadId: thread, runId: 1, model: 'selected-model', models: [{ value: 'selected-model', context_window: 1e6 }] });
  assert.equal(current.used, 20436);
  assert.equal(current.limit, 475000);
  assert.equal(current.source, 'native');
  assert.equal(contextWindowState(events, { threadId: 'other', runId: 1 }).used, null);
  assert.equal(contextWindowState(events, {}).used, null);
});

test('wire fallback takes last response not summed usage, ignores setup and other runs', () => {
  const req = (model, generate) => ({ type: 'model.request', runId: 1, payload: { transport_request_id: 'ws', request_body: { model, generate } } });
  const response = (used, runId = 1) => ({ type: 'model.response.completed', runId, payload: { transport_request_id: 'ws', response: { usage: { total_tokens: used } } } });
  const events = [req('actual'), response(100), response(200), req('prewarm', false), response(999), response(9999, 2)];
  const data = contextWindowState(events, { runId: 1, models: [{ value: 'actual', context_window: 1000 }] });
  assert.equal(data.used, 200);
  assert.equal(data.limit, 1000);
  assert.equal(data.source, 'response');
  assert.equal(formatTokenCount(17100), '17.1k');
  assert.equal(formatTokenCount(1e6), '1M');
  assert.equal(formatTokenCount(null), '?');
  assert.equal(formatTokenCount(0), '0');
});
