function toIsoNow() {
  return new Date().toISOString();
}

function asString(value) {
  return typeof value === 'string' ? value : '';
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function isToolItemType(value) {
  const type = asString(value).trim();
  if (!type) {
    return false;
  }

  if (type === 'agent_message' || type === 'message' || type === 'reasoning') {
    return false;
  }

  if (
    type === 'command_execution' ||
    type === 'web_search' ||
    type === 'web_search_call' ||
    type === 'file_search_call' ||
    type === 'function_call' ||
    type === 'computer_call' ||
    type === 'tool_call' ||
    type === 'mcp_call' ||
    type === 'mcp_tool_call'
  ) {
    return true;
  }

  return /(?:^|_)(tool|search|call)(?:_|$)/.test(type);
}

function summarizePayload(payload) {
  const type = asString(payload?.type);

  if (type === 'thread.started') {
    return 'Thread started';
  }

  if (type === 'turn.started') {
    return 'Turn started';
  }

  if (type === 'turn.completed') {
    const usage = payload?.usage || {};
    const input = toNumber(usage.input_tokens);
    const cached = toNumber(usage.cached_input_tokens || usage.cache_read_input_tokens);
    const output = toNumber(usage.output_tokens);
    return `Turn completed (in:${input} cached:${cached} out:${output})`;
  }

  if (type === 'error') {
    return asString(payload?.message) || 'Codex error';
  }

  if (type === 'item.started' || type === 'item.completed') {
    const item = payload?.item || {};
    if (isToolItemType(item.type)) {
      const status = asString(item.status || '').trim();
      const suffix = status ? ` (${status})` : '';
      return `Tool: ${asString(item.type) || 'tool'}${suffix}`;
    }
    if (item.type === 'agent_message') {
      const text = asString(item.text).trim();
      if (text) {
        return text.slice(0, 140);
      }
      return 'Agent message';
    }
    return `Item: ${asString(item.type) || 'unknown'}`;
  }

  return type || 'event';
}

function classifyPayload(payload) {
  const type = asString(payload?.type);
  const itemType = asString(payload?.item?.type);

  if (type === 'turn.started') {
    return 'request';
  }

  if (type === 'turn.completed') {
    return 'usage';
  }

  if (type === 'error') {
    return 'error';
  }

  if (itemType === 'agent_message') {
    return 'response';
  }

  if (isToolItemType(itemType)) {
    return 'tool';
  }

  return 'system';
}

export function normalizeCodexEvent({ payload, raw, stream, runId, seq, timestamp }) {
  const type = asString(payload?.type);
  const category = classifyPayload(payload);
  const item = payload?.item || null;
  const usage = payload?.usage || null;

  const normalized = {
    id: `${runId}-${seq}`,
    runId,
    seq,
    timestamp: timestamp || toIsoNow(),
    stream: stream || 'stdout',
    category,
    type,
    summary: summarizePayload(payload),
    payload,
    raw: asString(raw)
  };

  if (item) {
    normalized.item = item;
  }

  if (usage) {
    normalized.usage = {
      input_tokens: toNumber(usage.input_tokens),
      cached_input_tokens: toNumber(usage.cached_input_tokens || usage.cache_read_input_tokens),
      output_tokens: toNumber(usage.output_tokens),
      cache_creation_input_tokens: toNumber(usage.cache_creation_input_tokens)
    };
  }

  return normalized;
}

function parseJsonLine(line) {
  const text = String(line || '').trim();
  if (!text || !text.startsWith('{') || !text.endsWith('}')) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function createCodexEventParser({ runId, onEvent = () => {} } = {}) {
  const buffers = {
    stdout: '',
    stderr: ''
  };

  let sequence = 0;

  function flushLine(line, stream) {
    const payload = parseJsonLine(line);
    if (!payload || typeof payload !== 'object' || !payload.type) {
      return null;
    }

    sequence += 1;
    const event = normalizeCodexEvent({
      payload,
      raw: line,
      stream,
      runId,
      seq: sequence,
      timestamp: toIsoNow()
    });

    onEvent(event);
    return event;
  }

  function feed(chunk, stream = 'stdout') {
    const key = stream === 'stderr' ? 'stderr' : 'stdout';
    buffers[key] += String(chunk || '');

    const out = [];
    while (true) {
      const idx = buffers[key].indexOf('\n');
      if (idx < 0) {
        break;
      }

      const line = buffers[key].slice(0, idx);
      buffers[key] = buffers[key].slice(idx + 1);
      const parsed = flushLine(line, key);
      if (parsed) {
        out.push(parsed);
      }
    }

    return out;
  }

  function flush() {
    const out = [];
    for (const stream of ['stdout', 'stderr']) {
      const tail = buffers[stream];
      buffers[stream] = '';
      if (!tail) {
        continue;
      }
      const parsed = flushLine(tail, stream);
      if (parsed) {
        out.push(parsed);
      }
    }
    return out;
  }

  function getSequence() {
    return sequence;
  }

  return {
    feed,
    flush,
    getSequence
  };
}

export function accumulateCodexStats(stats, event) {
  const next = {
    event_count: toNumber(stats?.event_count),
    request_count: toNumber(stats?.request_count),
    response_count: toNumber(stats?.response_count),
    tool_call_count: toNumber(stats?.tool_call_count),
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
  } else if (event.category === 'tool') {
    if (event.type === 'item.completed' || event.type === 'model.tool_call') {
      next.tool_call_count += 1;
    }
  } else if (event.category === 'error') {
    next.error_count += 1;
  } else if (event.category === 'network') {
    next.network_count += 1;
    const type = asString(event.type);
    if (type.startsWith('network.request')) {
      next.network_request_count += 1;
    } else if (type.startsWith('network.response')) {
      next.network_response_count += 1;
    } else if (type.startsWith('network.ws')) {
      next.network_ws_count += 1;
    }
  }

  if (event.usage) {
    next.input_tokens += toNumber(event.usage.input_tokens);
    next.cached_input_tokens += toNumber(event.usage.cached_input_tokens);
    next.output_tokens += toNumber(event.usage.output_tokens);
  }

  return next;
}

export function defaultCodexStats() {
  return {
    event_count: 0,
    request_count: 0,
    response_count: 0,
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
