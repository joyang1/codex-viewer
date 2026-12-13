import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCodexBinary } from '../src/live/codex-binary.js';
import { buildStartCommand, deriveModelTraceEvents } from '../src/live-server.js';

test('explicit executable overrides app runtime, which overrides PATH when usable', () => {
  const options = { env: { CODEX_APP_RUNTIME_CLI_PATH: '/Applications/Example App/codex' }, executable: () => true };
  assert.equal(resolveCodexBinary(undefined, options), '/Applications/Example App/codex');
  assert.equal(resolveCodexBinary('codex', options), 'codex');
  assert.equal(resolveCodexBinary(undefined, { ...options, executable: () => false }), 'codex');
  assert.equal(resolveCodexBinary(undefined, { env: {} }), 'codex');
  assert.equal(resolveCodexBinary(undefined, { ...options, env: { CODEX_APP_RUNTIME_CLI_PATH: 'relative/codex' } }), 'codex');
});

test('runtime fallback validates an executable file and quotes paths containing spaces', () => {
  assert.equal(resolveCodexBinary(undefined, { env: { CODEX_APP_RUNTIME_CLI_PATH: process.execPath } }), process.execPath);
  assert.equal(resolveCodexBinary(undefined, { env: { CODEX_APP_RUNTIME_CLI_PATH: process.cwd() } }), 'codex');
  assert.equal(resolveCodexBinary(undefined, { env: { CODEX_APP_RUNTIME_CLI_PATH: '/missing/codex' } }), 'codex');
  assert.equal(buildStartCommand({}, '/Applications/Example App/codex'), "'/Applications/Example App/codex'");
  assert.match(buildStartCommand({ task: 'Reply OK' }, '/Applications/Example App/codex'), /^'\/Applications\/Example App\/codex' exec --json/);
});

test('opaque input items do not crash model request derivation', () => {
  const events = deriveModelTraceEvents({ type: 'network.ws.frame', category: 'network',
    url: 'wss://chatgpt.com/backend-api/codex/responses', direction: 'client_to_server',
    body_json: { type: 'response.create', input: [{type:'reasoning', encrypted_content:'opaque'}, {type:'item_reference', id:'ref'}] }
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].payload.input_item_count, 2);
  assert.match(events[0].payload.input_items[0].summary, /opaque/);
});
