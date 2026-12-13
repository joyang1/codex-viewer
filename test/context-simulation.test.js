import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveModelTraceEvents } from '../src/live-server.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { buildContextExport } from '../public/context-export.js';
import { retainCaptureEvent } from '../public/capture-retention.js';

// Independent harness oracle: owns the full input before transport encoding.
// The viewer only receives raw frames and derived protocol events, never this state.
function simulate(seed) {
  let randomState = seed;
  const random = () => ((randomState = (randomState * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  let seq = 0;
  const events = [];
  const expected = [];
  const threads = Array.from({ length: 3 }, (_, i) => ({ id: `thread-${i}`, history: [], lastResponse: null, run: i + 1 }));
  const frame = (thread, body, direction) => {
    const raw = { id: `raw-${++seq}`, runId: thread.run, type: 'network.ws.frame', category: 'network',
      request_id: `socket-${thread.id}-${thread.run}`, url: 'ws://localhost/v1/responses', direction, body_json: body };
    const derived = deriveModelTraceEvents(raw, { runId: thread.run, nextSeq: () => ++seq });
    retainCaptureEvent(events, raw, 25);
    for (const event of derived) retainCaptureEvent(events, event, 25);
    return derived[0];
  };
  const complete = (thread, id, output) => {
    for (const [index, item] of output.entries()) frame(thread, { type: 'response.output_item.done', output_index: index, item }, 'server_to_client');
    frame(thread, { type: 'response.completed', response: { id, status: 'completed', output: random() > 0.7 ? [...output].reverse() : output } }, 'server_to_client');
    thread.lastResponse = id;
  };
  for (let step = 0; step < 60; step++) {
    for (const thread of threads) {
      const turn = Math.floor(step / 5);
      if (step % 5 === 0) {
        thread.run += 3;
        frame(thread, { type: 'response.create', stream: true, generate: false, input: [], client_metadata: { thread_id: thread.id } }, 'client_to_server');
        complete(thread, `warm-${thread.id}-${turn}`, []);
        thread.history.push({ type: 'message', id: `u-${thread.id}-${step}`, role: 'user', content: [{ type: 'input_text', text: `User turn ${turn}: \u4e2d\u6587 \ud83d\ude80` }] });
      }
      if (step === 17 || step === 39) thread.history = [{ type: 'compaction', encrypted_content: `opaque-${thread.id}-${step}` }, { role: 'developer', content: `New rules ${step}` }];
      const resend = step % 5 === 0 || step === 17 || step === 39 || random() < 0.25;
      const input = resend ? structuredClone(thread.history) : [thread.history.at(-1)];
      const body = { type: 'response.create', model: 'fixture-model', stream: true, input,
        client_metadata: { thread_id: thread.id, turn_id: `${thread.id}-turn-${turn}` },
        tools: [{ type: 'function', name: `tool-version-${turn}`, parameters: { type: 'object' } }],
        unknown_field: { preserve: true, seed } };
      if (!resend) body.previous_response_id = thread.lastResponse;
      const request = frame(thread, body, 'client_to_server');
      expected.push({ id: request.id, input: structuredClone(thread.history), body: structuredClone(body) });
      const responseId = `response-${thread.id}-${step}`;
      const call = { type: 'custom_tool_call', id: `item-${thread.id}-${step}`, call_id: `call-${thread.id}-${step}`, name: 'read', input: JSON.stringify({ step }) };
      const output = random() > 0.5 ? [{ type: 'message', role: 'assistant', content: `Progress ${step}` }, call] : [call];
      complete(thread, responseId, output);
      thread.history.push(...output);
      const result = { type: 'custom_tool_call_output', call_id: call.call_id, output: step % 7 === 0
        ? [{ type: 'input_text', text: 'Page contents' }, { type: 'input_image', image_url: `data:image/png;base64,${Buffer.from('image'.repeat(20 + step)).toString('base64')}` }]
        : `result ${step} \n \\ " preserved` };
      thread.history.push(result);
      for (let n = 0; n < 4; n++) frame(thread, { type: 'response.output_text.delta', delta: 'evictable' }, 'server_to_client');
    }
  }
  return { events, expected };
}

for (const seed of [1, 17, 103, 991, 4099]) {
  test(`independent harness simulation seed ${seed}: every one of 180 inference inputs matches after retention and reload`, () => {
    const { events, expected } = simulate(seed);
    const restored = JSON.parse(JSON.stringify(events));
    assert.ok(restored.length > 25, 'Context evidence survives the soft display budget');
    for (const point of expected) {
      const context = inspectRequestContext(restored, point.id, { scope: 'linked' });
      const exported = buildContextExport(context);
      assert.deepEqual(context.chain.issues, [], point.id);
      assert.deepEqual(exported.context.input, point.input, point.id);
      assert.deepEqual(context.body, point.body);
      assert.deepEqual(exported.context.tools, point.body.tools);
      assert.equal(exported.metrics.context_input_characters, JSON.stringify(point.input).length);
    }
  });
}
