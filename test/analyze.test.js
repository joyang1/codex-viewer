import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRecords } from '../src/core/analyze.js';
import { loadRawEvents } from '../src/core/load-events.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fixture = path.join(__dirname, 'fixtures', 'sample.jsonl');

test('loadRawEvents reads jsonl records', async () => {
  const loaded = await loadRawEvents(fixture);
  assert.equal(loaded.records.length, 6);
  assert.equal(loaded.files.length, 1);
});

test('analyzeRecords extracts core categories', async () => {
  const loaded = await loadRawEvents(fixture);
  const { summary } = analyzeRecords(loaded.records);

  assert.equal(summary.totalEvents, 6);
  assert.ok(summary.categoryCounts.request >= 1);
  assert.ok(summary.categoryCounts.tool_call >= 1);
  assert.ok(summary.categoryCounts.skill_call >= 1);
  assert.ok(summary.categoryCounts.agent_md >= 1);
  assert.ok(summary.categoryCounts.multimodal_image >= 1);
  assert.ok(summary.tokens.total >= 176);
});
