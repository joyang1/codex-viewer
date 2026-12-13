import test from 'node:test';
import assert from 'node:assert/strict';
import { describeRequestSequence } from '../public/context-selection.js';
import { inspectRequestContext } from '../public/context-inspector.js';

const request = (id, body = {}, transport = 'one', source = `wire-${id}`) => ({
  id, runId: 1, type: 'model.request', payload: { request_body: body, transport_request_id: transport, source_event_id: source }
});

test('six wire requests are five generation attempts and one generate=false prewarm', () => {
  const events = [request('warm', { generate: false }), ...Array.from({ length: 5 }, (_, i) => request(`call-${i}`, { client_metadata: { turn_id: 'turn' } }))];
  const sequence = describeRequestSequence(events, 'call-0');
  assert.equal(sequence.total, 6);
  assert.equal(sequence.generation, 5);
  assert.equal(sequence.prewarm, 1);
  assert.equal(sequence.selected.generationIndex, 1);
  assert.equal(sequence.selected.wireIndex, 2);
  assert.equal(sequence.laterGenerations, 4);
  assert.equal(sequence.latest.requestId, 'call-4');
  assert.deepEqual(sequence.entries.map((entry) => entry.turnCallIndex), [null, 1, 2, 3, 4, 5]);
});

test('empty input does not imply prewarm and retries remain generation attempts', () => {
  const events = [request('empty', { input: [] }), request('retry', { input: [] })];
  assert.equal(describeRequestSequence(events, 'retry').generation, 2);
  assert.equal(describeRequestSequence(events, 'retry').prewarm, 0);
  assert.equal(describeRequestSequence([], 'missing').latest, null);
});

test('selecting a raw request opens its derived request, not the preceding call', () => {
  const events = [request('old', { input: ['old'] }),
    { id: 'wire-new', runId: 1, type: 'network.ws.frame', request_id: 'one' },
    request('new', { input: ['new'] })];
  assert.equal(inspectRequestContext(events, 'wire-new').event.id, 'new');
  assert.deepEqual(inspectRequestContext(events, 'wire-new').input, ['new']);
});

test('interleaved responses select the matching connection instead of the most recent request', () => {
  const events = [request('a', { input: ['A'] }, 'socket-a'), request('b', { input: ['B'] }, 'socket-b'),
    { id: 'response-a', runId: 1, type: 'model.response.completed', payload: { transport_request_id: 'socket-a', response: { id: 'ra', output: [] } } }];
  assert.equal(inspectRequestContext(events, 'response-a').event.id, 'a');
  events.push({ id: 'unknown', runId: 1, type: 'network.ws.frame', request_id: 'unobserved' });
  assert.equal(inspectRequestContext(events, 'unknown'), null);
  assert.equal(inspectRequestContext(events, 'missing').event.id, 'b');
});
