import test from 'node:test';
import assert from 'node:assert/strict';
import { accumulateCodexStats, defaultCodexStats } from '../src/live/usage-stats.js';
import { retainedStats } from '../public/trace-tools.js';
import { contextWindowState } from '../public/context-window.js';
import { contextComposition } from '../public/context-breakdown.js';
import { inspectRequestContext } from '../public/context-inspector.js';
import { describeRequestSequence } from '../public/context-selection.js';
import { conversationTraceEvents, requestContextFor } from '../public/conversation-trace.js';

const tokens = (input_tokens, cached_input_tokens, output_tokens) => ({ input_tokens, cached_input_tokens, output_tokens });
const turn = (usage, runId = 1) => ({ type: 'turn.completed', runId, usage });
const request = (id, transport = id, body = {}, extra = {}) => ({
  id, type: 'model.request', runId: 1,
  payload: { transport_request_id: transport, request_body: { input: [id], ...body }, ...extra }
});
const response = (transport, id, usage, extra = {}) => ({
  id: 'done-' + id, type: 'model.response.completed', runId: 1,
  payload: { transport_request_id: transport, response_id: id, response: { id, usage, output: [] }, ...extra }
});
function checkUsage(events, expected, completions) {
  const original = structuredClone(events);
  const live = events.reduce(accumulateCodexStats, defaultCodexStats());
  assert.deepEqual(tokens(live.input_tokens, live.cached_input_tokens, live.output_tokens), expected);
  assert.equal(live.completion_count, completions);
  assert.deepEqual(retainedStats(JSON.parse(JSON.stringify(events))), live);
  assert.deepEqual(events, original);
}

test('one partial wire turn uses CLI totals once until all generation usage arrives', () => {
  const first = response('a', 'ra', tokens(10, 2, 3));
  const events = [request('a'), first, first, request('b'), turn(tokens(40, 20, 6))];
  checkUsage(events, tokens(40, 20, 6), 1);
  events.push(response('b', 'rb'));
  checkUsage(events, tokens(40, 20, 6), 2);
  events.push(response('b', 'rb', tokens(28, 15, 2)));
  checkUsage(events, tokens(38, 17, 5), 2);
});

test('duplicate completions fill only missing fields; explicit wire zero beats CLI and normalized defaults', () => {
  const partial = response('q', 'r', { input_tokens: 8, input_tokens_details: { cached_tokens: 0 } });
  partial.usage = tokens(8, 0, 0);
  const events = [request('q'), partial, turn(tokens(100, 20, 4))];
  checkUsage(events, tokens(8, 0, 4), 1);
  events.push(response('q', 'r', tokens(8, 7, 3)));
  checkUsage(events, tokens(8, 0, 3), 1);
});

test('late duplicate of a previous turn must not cancel a CLI-only turn', () => {
  const done = response('a', 'ra', tokens(10, 3, 2));
  const events = [request('a'), done, turn(tokens(10, 3, 2)), { type: 'turn.started', runId: 1 }];
  checkUsage([...events, turn(tokens(30, 6, 4)), done], tokens(40, 9, 6), 1);
  checkUsage([...events, done, turn(tokens(30, 6, 4))], tokens(40, 9, 6), 1);
});

test('CLI counters reset independently, including after a wire-accounted turn', () => {
  const resume = runId => ({ type: 'thread.started', runId, payload: { thread_id: 'thread' } });
  const events = [resume(1), request('a'), response('a', 'ra', tokens(10, 3, 2)), turn(tokens(100, 60, 15)),
    resume(2), turn(tokens(130, 5, 18), 2), resume(3), turn(tokens(140, 7, 20), 3)];
  checkUsage(events, tokens(50, 10, 7), 1);
});

test('prewarm duplicates and delayed setup frames never become generation usage', () => {
  const warm = request('warm', 'ws', {}, { request_phase: 'setup' });
  const setup = response('ws', 'warm-id', tokens(80, 70, 1));
  const start = { ...setup, id: 'start', type: 'model.response.started' };
  const generation = request('q', 'ws');
  const events = [warm, start, generation, response('ws', 'r', tokens(8, 3, 2)), setup, setup];
  checkUsage(events, tokens(8, 3, 2), 1);
  assert.equal(contextWindowState(events, { runId: 1 }).used, 10);
  assert.equal(describeRequestSequence([warm, generation], 'q').prewarm, 1);
});

test('context meter uses latest successful generation by request order, not frame arrival', () => {
  const events = [request('old'), request('new'), response('new', 'r2', tokens(10, 2, 3)),
    response('old', 'r1', tokens(100, 10, 3)), request('fail'),
    response('fail', 'r3', tokens(200, 0, 1), { status: 'failed' })];
  assert.equal(contextWindowState(events, { runId: 1 }).used, 13);
  checkUsage(events, tokens(110, 12, 6), 2);
});

test('a conflicting response thread cannot supply another session with a parent, window or selection', () => {
  const first = request('a', 'ws', {}, { thread_id: 'a' });
  const foreign = response('ws', 'rb', tokens(60, 0, 1), { thread_id: 'b' });
  const next = request('next', 'n', { previous_response_id: 'rb' }, { thread_id: 'a' });
  const events = [first, foreign, next];
  const context = inspectRequestContext(events, next.id, { scope: 'linked' });
  assert.deepEqual(context.input, ['next']);
  assert.equal(context.referencedResponse, null);
  assert.equal(inspectRequestContext(events, foreign.id), null);
  assert.equal(requestContextFor(events, foreign).modelRequest, null);
  assert.equal(contextWindowState(events, { threadId: 'a', runId: 1 }).used, null);
});

test('passive capture does not assign anonymous traffic to a named thread', () => {
  const events = [request('mine', 'a', {}, { thread_id: 'a' }), response('a', 'ra', tokens(12, 1, 2)),
    request('other'), response('other', 'rb', tokens(100, 0, 1))].map(e => ({ ...e, runId: 0 }));
  const options = { runId: 0, threadId: 'a' };
  assert.equal(contextWindowState(events, options).used, 14);
  assert.equal(contextComposition(events, options).requestId, 'mine');
});

test('selecting a delayed completion on a reused socket follows its first response frame', () => {
  const first = request('first', 'ws');
  const late = response('ws', 'r1', tokens(10, 0, 1));
  const events = [first, { ...late, id: 'start', type: 'model.response.started' },
    request('second', 'ws'), response('ws', 'r2', tokens(20, 0, 2)), late];
  assert.equal(requestContextFor(events, late).modelRequest.id, first.id);
  assert.equal(inspectRequestContext(events, late.id).event.id, first.id);
  assert.equal(contextWindowState(events, { runId: 1 }).used, 22);
});

test('anonymous run 0 without connection evidence cannot join another request by response ID alone', () => {
  const events = [request('first', null), response(null, 'r1'), request('next', null, { previous_response_id: 'r1' })]
    .map(e => ({ ...e, runId: 0 }));
  const view = inspectRequestContext(events, 'next', { scope: 'linked' });
  assert.deepEqual(view.requests.map(e => e.id), ['next']);
  assert.deepEqual(view.input, ['next']);
  assert.ok(view.chain.issues.length);
});

test('an untagged late response stays with its original thread after socket reuse', () => {
  const done = response('ws', 'ra', tokens(10, 2, 1));
  const events = [request('a', 'ws', {}, { thread_id: 'a' }),
    { ...done, id: 'start', type: 'model.response.started' },
    request('b', 'ws', {}, { thread_id: 'b' }), done,
    request('c', 'ws', { previous_response_id: 'ra' }, { thread_id: 'b' })];
  const view = inspectRequestContext(events, 'c', { scope: 'linked' });
  assert.deepEqual(view.input, ['c']);
  assert.equal(contextWindowState(events, { threadId: 'b', runId: 1 }).used, null);
  assert.equal(contextWindowState(events, { threadId: 'a', runId: 1 }).used, 11);
});

test('a retained completion without a request cannot reuse an already closed turn', () => {
  const usage = tokens(10, 3, 2);
  const events = [request('a', 'ws'), response('ws', 'ra', usage), turn(usage),
    { type: 'turn.started', runId: 1 }, response('ws', 'rb', usage), turn(usage)];
  checkUsage(events, tokens(20, 6, 4), 2);
});

test('a late setup frame cannot close a generation whose usage arrives after the next turn', () => {
  const setup = response('ws', 'setup', tokens(90, 0, 1), { phase: 'setup' });
  const events = [request('a', 'ws'), setup, turn(tokens(11, 5, 3)),
    { type: 'turn.started', runId: 1 }, turn(tokens(20, 6, 4)),
    response('ws', 'ra', tokens(10, 4, 2))];
  checkUsage(events, tokens(30, 10, 6), 1);
});

test('a duplicate terminal cannot invalidate a different completed response on the socket', () => {
  const first = response('ws', 'r1');
  const events = [request('a', 'ws'), first, request('b', 'ws'), response('ws', 'r2'),
    { ...first, id: 'repeated' }, request('c', 'ws', { previous_response_id: 'r2' })];
  assert.deepEqual(inspectRequestContext(events, 'c', { scope: 'linked' }).input, ['b', 'c']);
});

const session = (id, submission_id, runId = 1) => ({ id, runId, type: 'session.request', payload: { submission_id } });
const ids = (events, conversation) => conversationTraceEvents(events, conversation).map(event => event.id);

test('reused run ids do not join different submissions to saved or pending turns', () => {
  const turn = { run_id: 1, submission_id: 'mine' };
  const events = [session('foreign', 'other'), request('other-request')];
  for (const conversation of [{ turns: [turn] }, { pendingTurn: turn }, { pending_turn: turn }]) {
    assert.deepEqual(ids(events, conversation), []);
    assert.deepEqual(ids([session('legacy'), request('q')], conversation), ['legacy', 'q']);
    assert.deepEqual(ids([session('own', 'mine'), request('q')], conversation), ['own', 'q']);
  }
  assert.deepEqual(ids(events, { turns: [{ run_id: 1 }] }), ['foreign', 'other-request']);
});

test('submission conflicts are local to a session.request segment, not the whole native history', () => {
  const thread = '01234567-89ab-cdef-0123-456789abcdef';
  const events = [session('past', 'earlier', 2), { ...request('prior', 'a', {}, { thread_id: thread }), runId: 2 },
    session('own', 'mine'), request('first'), session('foreign', 'other'), request('other-request'),
    { id: 'prior-end', runId: 2, type: 'turn.completed' }, session('own-again', 'again'), request('second')];
  const conversation = { native_thread_id: thread, turns: [{ run_id: 1, submission_id: 'mine' }],
    pendingTurn: { run_id: 1, submission_id: 'again' } };
  assert.deepEqual(ids(events, conversation), ['past', 'prior', 'own', 'first', 'prior-end', 'own-again', 'second']);
});
