import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveModelTraceEvents } from '../src/live/model-trace.js';
import { createCaptureBuffer } from '../src/live/capture-buffer.js';
import { parseSseChunkBuffer } from '../src/live/proxy/sse-parser.js';
import { retainedStats, traceBlob, buildTraceExport } from '../public/trace-tools.js';
import { capturedAssistantText } from '../public/conversation-output.js';
import { requestContextFor, runTraceEvents, conversationTraceEvents } from '../public/conversation-trace.js';
import { contextWindowState } from '../public/context-window.js';
import { pendingSnapshot } from '../public/run-controls.js';
import { measureContextRecord } from '../public/context-metrics.js';

const request = (id, runId = 1, thread = 'a') => ({
  id,
  runId,
  type: 'model.request',
  payload: { transport_request_id: id, request_body: { model: 'fresh', client_metadata: { thread_id: thread } } }
});
const completion = (id, tokens, runId = 1) => ({
  id: 'done-' + id,
  type: 'model.response.completed',
  runId,
  payload: {
    transport_request_id: id,
    response_id: 'r-' + id,
    response: { usage: { total_tokens: tokens } }
  }
});

test('all SSE line endings, chunk boundaries and repeated deltas preserve assistant text', () => {
  for (const newline of ['\n', '\r\n', '\r']) {
    const entries = ['ha', 'ha'].map((delta) => ({ type: 'response.output_text.delta', delta, item_id: 'm' }));
    entries.push({
      type: 'response.output_item.done',
      item: { type: 'message', id: 'm', role: 'assistant', content: [{ type: 'output_text', text: 'haha!' }] }
    });
    entries.push({ type: 'response.completed', response: { id: 'r', usage: { input_tokens: 16, output_tokens: 3 } } });
    const encode = (event) => 'data: ' + JSON.stringify(event) + newline + newline;
    const wire = entries.map(encode).join('');
    // CR itself is a legal terminator, so the first chunk may already deliver an event.
    for (let split = 0; split <= wire.length; split++) {
      const first = parseSseChunkBuffer(wire.slice(0, split));
      const second = parseSseChunkBuffer(first.remaining + wire.slice(split));
      assert.deepEqual(
        [...first.events, ...second.events].map((s) => JSON.parse(s)),
        entries
      );
    }
    let seq = 0;
    const events = deriveModelTraceEvents(
      {
        id: 'raw',
        runId: 1,
        category: 'network',
        type: 'network.response',
        request_id: 'a',
        url: 'https://example.test/v1/responses',
        body_text: wire
      },
      { runId: 1, nextSeq: () => ++seq }
    );
    assert.equal(capturedAssistantText(events.slice(0, 2), 1), 'haha');
    assert.equal(capturedAssistantText(events, 1), 'haha!');
    assert.equal(retainedStats(events).input_tokens, 16);
    const legacy = events.map((e) => ({ ...e, payload: { ...e.payload, sse_index: undefined } }));
    assert.equal(capturedAssistantText(legacy, 1), 'haha!');
  }
});

test('older native snapshots do not mask a fresh response on a resumed run', () => {
  const events = [
    { type: 'native.context', runId: 1, payload: { thread_id: 'a', model: 'old', used_tokens: 9000 } },
    request('q', 2),
    completion('q', 42, 2)
  ];
  const options = {
    threadId: 'a',
    runId: 2,
    model: 'fresh',
    models: [{ value: 'fresh', context_window: 500000, effective_context_window_percent: 95 }]
  };
  const usage = contextWindowState(events, options);
  assert.equal(usage.used, 42);
  assert.equal(usage.model, 'fresh');
  assert.equal(usage.limit, 475000);
  events.push({ type: 'native.context', runId: 2, payload: { thread_id: 'a', model: 'fresh', used_tokens: 44 } });
  assert.equal(contextWindowState(events, options).used, 44);
});

test('oversized events cannot evict an entire archive on ingestion or restart', () => {
  const keep = { id: 'old', type: 'model.request' };
  const huge = { id: 'huge', type: 'network.request', body_text: 'x'.repeat(2000) };
  const events = [keep, huge];
  const buffer = createCaptureBuffer(events, 50, 1024);
  assert.deepEqual(buffer.initialDrops, [huge]);
  assert.deepEqual(buffer.add(huge), [huge]);
  assert.deepEqual(events, [keep]);
  assert.equal(buffer.bytes, Buffer.byteLength(JSON.stringify(keep)));
});

test('raw inspection uses wire order and request IDs, including passive run 0 and delayed responses', () => {
  const first = request('first', 0);
  const second = request('second', 0);
  const foreign = request('foreign', 0, 'other');
  const end = completion('first', 200, 0);
  const unknown = completion('unknown', 4, 0);
  const events = [first, foreign, second, end, unknown];
  events.forEach((e, i) => {
    e.seq = 100 - i;
  });
  assert.deepEqual(runTraceEvents(events, end), [first, second, end]);
  assert.equal(requestContextFor(events, end).modelRequest, first);
  assert.equal(requestContextFor(events, unknown).modelRequest, null);
  assert.deepEqual(requestContextFor(events, first).modelRequests, [first]);
  const start = { id: 'start', type: 'session.request', runId: 1 };
  assert.equal(requestContextFor([start, request('later')], start).modelRequest, null);
});

test('CLI executions, model calls and legacy cached fields are separate counters', () => {
  const tool = {
    category: 'tool',
    type: 'model.tool_call',
    runId: 1,
    payload: { response_id: 'r1', item: { call_id: 'c' } }
  };
  const execution = {
    category: 'tool',
    type: 'item.completed',
    runId: 1,
    item: { type: 'command_execution', id: 'cmd' }
  };
  const done = completion('one', 18);
  done.usage = { input_tokens: 15, cached_input_tokens: 0, output_tokens: 3 };
  done.payload.response.usage.input_tokens_details = { cached_tokens: 12 };
  const data = retainedStats([tool, tool, execution, execution, done, done]);
  assert.equal(data.tool_call_count, 1);
  assert.equal(data.model_tool_count, 1);
  assert.equal(data.cli_execution_count, 1);
  assert.equal(data.cached_input_tokens, 12);
  assert.equal(data.input_tokens, 15);
  assert.equal(data.output_tokens, 3);
  assert.equal(done.usage.cached_input_tokens, 0);
});

test('a native cumulative CLI fallback is not counted again on resume', () => {
  const run = (runId, thread_id, input_tokens) => [
    { type: 'thread.started', runId, payload: { thread_id } },
    { type: 'turn.started', runId },
    { type: 'turn.completed', runId, usage: { input_tokens, output_tokens: 2 } }
  ];
  const data = retainedStats([...run(1, 'a', 100), ...run(2, 'b', 25), ...run(3, 'a', 130)]);
  assert.equal(data.input_tokens, 155);
  assert.equal(data.output_tokens, 4);
});

test('snapshot reconciliation never applies a different submission to the pending draft', () => {
  const pending = { submission_id: 'one', run_id: 1, accepted: true };
  const other = {
    runId: 2,
    status: { state: 'failed', error: 'unrelated' },
    native_session: { run_id: 2, submission_id: 'two' },
    events: [
      { type: 'session.request', runId: 1, payload: { submission_id: 'one' } },
      { type: 'session.completed', runId: 1 }
    ]
  };
  assert.deepEqual(pendingSnapshot(pending, other), { runId: 1, status: { state: 'exited', exitCode: 0 } });
  assert.deepEqual(pendingSnapshot({ submission_id: 'missing' }, other), { unconfirmed: true });
  const live = {
    ...other,
    runId: 1,
    status: { state: 'running' },
    native_session: { run_id: 1, submission_id: 'one' }
  };
  assert.equal(pendingSnapshot(pending, live).status.state, 'running');
  assert.equal(pendingSnapshot(pending, { ...other, events: [] }).status.outcome, 'interrupted');
});

test('an anonymous external socket cannot join a known session sharing passive run 0', () => {
  const thread = '01234567-89ab-cdef-0123-456789abcdef';
  const mine = request('mine', 0, thread);
  mine.payload.connection_id = 'a';
  const event = (id, connection_id, request_id) => ({
    id,
    connection_id,
    request_id,
    runId: 0,
    type: 'network.ws.frame'
  });
  const events = [
    mine,
    event('connection', 'a', 'a'),
    event('mine-response', 'a', 'mine'),
    event('unknown', 'b', 'different'),
    event('other', 'a', 'new-request')
  ];
  assert.deepEqual(conversationTraceEvents(events, { native_thread_id: thread }), events.slice(0, 3));
  assert.deepEqual(runTraceEvents(events, events[2]), events.slice(0, 3));
  assert.equal(requestContextFor(events, events[3]).modelRequest, null);
});

test('filtered export freezes selection before resolving only the requested raw bodies', async () => {
  const events = ['first', 'second'].map((id) => ({ type: 'network.request', id, summary: id, deferred_body: true }));
  const trace = buildTraceExport(events, {
    filtered: true,
    query: 'first',
    statsScope: 'retained-conversation',
    stats: retainedStats(events)
  });
  const reads = [];
  const blob = await traceBlob(trace, async (event) => {
    reads.push(event.id);
    return { id: event.id, type: event.type, body_text: 'raw'.repeat(450000) };
  });
  const parsed = JSON.parse(await blob.text());
  assert.deepEqual(reads, ['first']);
  assert.equal(parsed.run_stats.event_count, 2);
  assert.equal(parsed.exported_event_count, 1);
  assert.equal(parsed.events[0].body_text.length, 1350000);
  assert.equal(events[0].deferred_body, true);
  assert.deepEqual(JSON.parse(await (await traceBlob(buildTraceExport([]))).text()).events, []);
  await assert.rejects(
    traceBlob(trace, async () => {
      throw Error('Not retained');
    }),
    /Not retained/
  );
});

test('shared history metrics retain JSON punctuation, unicode, repeated entries and nulls', () => {
  const shared = { type: 'message', content: '中文\n"quoted"' };
  const values = [shared, 1, null, shared, 'a', false, undefined];
  const cache = new Map();
  for (const input of [[], values, values.slice(1), values]) {
    const row = measureContextRecord(
      { linked: input.map((value) => ({ value })), body: { input }, snapshotIssues: [] },
      cache
    );
    assert.equal(row.context_input_characters, JSON.stringify(input).length);
  }
});
