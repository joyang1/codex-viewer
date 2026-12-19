import { failedResponse, isSetup } from './context-selection.js';

const toNumber = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
const ledgers = new WeakMap();
const fields = ['input_tokens', 'cached_input_tokens', 'output_tokens'];
const counters = () => ({ input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 });

function newTurn() {
  return {
    pending: 0, responses: 0, wire: counters(), covered: counters(), counted: counters(),
    fallback: null, modelCalls: new Set(), executions: new Set()
  };
}

// A CLI delta describes the entire turn, not just its missing responses.
// Replace the contribution of each field once its wire evidence is complete.
function reconcile(next, turn) {
  for (const field of fields) {
    const complete = !turn.pending && turn.responses && turn.covered[field] === turn.responses;
    const value = complete ? turn.wire[field] : Math.max(turn.wire[field], turn.fallback?.[field] || 0);
    next[field] += value - turn.counted[field];
    turn.counted[field] = value;
  }
}

function cliDelta(ledger, thread, event) {
  const totals = ledger.totals.get(thread) || {};
  const usage = event.payload?.usage || event.usage;
  const delta = counters();
  for (const field of fields) {
    const value = usage[field] ?? (field === 'cached_input_tokens' ? usage.cache_read_input_tokens : null);
    if (value == null || !Number.isFinite(Number(value)) || value < 0) continue;
    // A reset or omission of one counter must not replay unrelated totals.
    delta[field] = value >= totals[field] ? value - totals[field] : Number(value);
    totals[field] = Number(value);
  }
  if (thread) ledger.totals.set(thread, totals);
  return delta;
}

function wireUsage(event) {
  const raw = event.payload?.response?.usage || event.payload?.usage;
  const usage = raw || event.usage;
  // A normalized zero can be a placeholder for an absent protocol field.
  const normalized = field => event.usage?.[field] || undefined;
  return {
    input_tokens: usage?.input_tokens ?? usage?.prompt_tokens ?? normalized('input_tokens'),
    output_tokens: usage?.output_tokens ?? usage?.completion_tokens ?? normalized('output_tokens'),
    cached_input_tokens:
      usage?.input_tokens_details?.cached_tokens ??
      usage?.prompt_tokens_details?.cached_tokens ??
      usage?.cached_input_tokens ??
      usage?.cache_read_input_tokens ??
      normalized('cached_input_tokens')
  };
}

function account(next, event, ledger) {
  const p = event.payload || {};
  const run = event.runId ?? 0;
  const key = run + ':' + (p.transport_request_id || event.request_id || p.connection_id || event.connection_id || '');
  if (event.type === 'thread.started' && event.stream !== 'stderr' && p.thread_id) {
    ledger.threads.set(run, p.thread_id);
  }
  if (!ledger.turns.has(run) || (event.type === 'turn.started' && event.stream !== 'stderr')) {
    ledger.turns.set(run, newTurn());
  }
  const current = ledger.turns.get(run);
  const thread = p.request_body?.client_metadata?.thread_id || p.thread_id || event.thread_id;
  if (event.category === 'tool' && (event.type === 'model.tool_call' || event.type === 'item.completed')) {
    const model = event.type === 'model.tool_call';
    const calls = model ? current.modelCalls : current.executions;
    const item = event.item || p.item;
    const identifier = item?.call_id || item?.id || p.item_id || event.id;
    const id = model && identifier ? JSON.stringify([p.response_id || key, identifier]) : identifier || Symbol();
    if (!calls.has(id)) {
      // One model request may be observed again as a CLI item, or cause several executions.
      const previous = current.modelCalls.size || current.executions.size;
      calls.add(id);
      next.tool_call_count += (current.modelCalls.size || current.executions.size) - previous;
      if (model) next.model_tool_count++;
      else next.cli_execution_count++;
    }
  }
  if (event.type === 'model.request') {
    const warm = isSetup(event);
    const retry = Number(p.request_body?.client_metadata?.retry_attempt || p.retry_attempt) > 0;
    if (warm) next.prewarm_count++;
    else if (retry) next.retry_count++;
    else next.generation_count++;
    if (!warm) current.pending++;
    ledger.requests.set(key, { warm, thread, turn: current, pending: !warm });
    return;
  }
  if (event.type === 'network.ws.retry') next.handshake_retry_count++;
  if (event.type === 'turn.completed' && (event.usage || p.usage) && event.stream !== 'stderr' && !current.fallback) {
    // Native resume can report a running thread total. Keep a baseline even when
    // this turn used wire evidence, so a later CLI-only turn cannot recount it.
    current.fallback = cliDelta(ledger, thread || ledger.threads.get(run), event);
    reconcile(next, current);
    return;
  }
  const error = ['network.ws.error', 'network.error', 'model.response.error'].includes(event.type);
  const terminal = event.type === 'model.response.completed';
  const id = p.response_id || p.response?.id;
  if (!error && !terminal && !(id && event.type?.startsWith('model.'))) return;
  const active = ledger.requests.get(key);
  const stream = id && JSON.stringify([key, id]);
  const scope = thread || (stream && ledger.responseThreads.get(stream)) || active?.thread || ledger.threads.get(run) ||
    run || p.connection_id || event.connection_id || key;
  const identity = id ? JSON.stringify([scope, id]) : JSON.stringify([scope, null, p.source_event_id || event.id || key]);
  // Bind on the first response frame, before a reused socket can change owners.
  let owner = ledger.responses.get(identity);
  if (owner === true) return;
  if (!owner) {
    const setup = isSetup(event);
    const phaseMatches = setup ? active?.warm : !(active?.warm && p.phase === 'generation');
    const request = active && phaseMatches && (!thread || !active.thread || thread === active.thread) ? active : null;
    owner = { request, turn: request?.turn || current, warm: request?.warm || setup };
    if (stream && (thread || request?.thread)) ledger.responseThreads.set(stream, scope);
    if (terminal || id) ledger.responses.set(identity, owner);
  }
  if (!terminal && !error) return;
  const { turn, request } = owner;
  if (request && request === active) ledger.requests.delete(key);
  if (request?.pending) {
    request.pending = false;
    turn.pending--;
  }
  if (error || owner.warm || isSetup(event) || failedResponse(event)) {
    if (terminal || id) ledger.responses.set(identity, true);
    reconcile(next, turn);
    return;
  }
  if (!owner.seen) {
    owner.seen = new Set();
    next.completion_count++;
    turn.responses++;
  }
  const usage = wireUsage(event);
  for (const field of fields) {
    const value = usage[field];
    if (owner.seen.has(field) || value == null || !Number.isFinite(Number(value)) || value < 0) continue;
    owner.seen.add(field);
    turn.covered[field]++;
    turn.wire[field] += Number(value);
  }
  // Keep only a deduplication marker once no later frame can fill more fields.
  if (owner.seen.size === fields.length) ledger.responses.set(identity, true);
  reconcile(next, turn);
}

export function accumulateCodexStats(stats, event) {
  const ledger = ledgers.get(stats) || {
    turns: new Map(),
    threads: new Map(),
    totals: new Map(),
    requests: new Map(),
    responses: new Map(),
    responseThreads: new Map()
  };
  const next = {
    completion_count: toNumber(stats?.completion_count),
    handshake_retry_count: toNumber(stats?.handshake_retry_count),
    prewarm_count: toNumber(stats?.prewarm_count),
    generation_count: toNumber(stats?.generation_count),
    retry_count: toNumber(stats?.retry_count),
    event_count: toNumber(stats?.event_count),
    request_count: toNumber(stats?.request_count),
    response_count: toNumber(stats?.response_count),
    tool_call_count: toNumber(stats?.tool_call_count),
    model_tool_count: toNumber(stats?.model_tool_count),
    cli_execution_count: toNumber(stats?.cli_execution_count),
    error_count: toNumber(stats?.error_count),
    network_count: toNumber(stats?.network_count),
    network_request_count: toNumber(stats?.network_request_count),
    network_response_count: toNumber(stats?.network_response_count),
    network_ws_count: toNumber(stats?.network_ws_count),
    input_tokens: toNumber(stats?.input_tokens),
    cached_input_tokens: toNumber(stats?.cached_input_tokens),
    output_tokens: toNumber(stats?.output_tokens)
  };

  next.event_count += 1;

  if (event.category === 'request') {
    next.request_count += 1;
  } else if (event.category === 'response') {
    next.response_count += 1;
  } else if (event.category === 'error') {
    next.error_count += 1;
  } else if (event.category === 'network') {
    next.network_count += 1;
    const type = String(event.type || '');
    if (type.startsWith('network.request')) {
      next.network_request_count += 1;
    } else if (type.startsWith('network.response')) {
      next.network_response_count += 1;
    } else if (type.startsWith('network.ws')) {
      next.network_ws_count += 1;
    }
  }

  account(next, event, ledger);
  ledgers.set(next, ledger);

  return next;
}

export function defaultCodexStats() {
  return {
    generation_count: 0,
    prewarm_count: 0,
    retry_count: 0,
    completion_count: 0,
    handshake_retry_count: 0,
    event_count: 0,
    request_count: 0,
    response_count: 0,
    model_tool_count: 0,
    cli_execution_count: 0,
    tool_call_count: 0,
    error_count: 0,
    network_count: 0,
    network_request_count: 0,
    network_response_count: 0,
    network_ws_count: 0,
    input_tokens: 0,
    cached_input_tokens: 0,
    output_tokens: 0
  };
}
