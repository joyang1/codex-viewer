import { extractMessageBody, extractUsage, parseSseChunkBuffer, safeJsonStringify, safeJsonParse, nowIso as isoNow, truncateText } from './proxy/index.js';
import { assistantMessageText } from '../../public/conversation-output.js';

function collectTextFragments(value, out, depth = 0) {
  if (depth > 4 || out.length >= 10 || value == null) {
    return;
  }

  if (typeof value === 'string') {
    const text = value.trim();
    if (text) {
      out.push(text);
    }
    return;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    out.push(String(value));
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectTextFragments(item, out, depth + 1);
      if (out.length >= 10) {
        break;
      }
    }
    return;
  }

  if (typeof value === 'object') {
    for (const key of ['text', 'input_text', 'output_text', 'content', 'message', 'value', 'output', 'result', 'results', 'response', 'stdout', 'stderr', 'query']) {
      if (key in value) {
        collectTextFragments(value[key], out, depth + 1);
        if (out.length >= 10) {
          return;
        }
      }
    }
  }
}

function extractReadableText(value) {
  const fragments = [];
  collectTextFragments(value, fragments);
  return fragments.join('\n').trim();
}

function modelTraceSummaryFromInput(body) {
  const text = extractReadableText(body?.input ?? body?.instructions ?? body);
  return text ? truncateText(text, 180) : 'Model request';
}

function summarizeNormalizedMessages(messages, fallbackBody) {
  if (Array.isArray(messages) && messages.length > 0) {
    const fragments = messages
      .map((entry) => (entry && typeof entry.text === 'string' ? entry.text.trim() : ''))
      .filter(Boolean);
    const text = fragments.join('\n');
    if (text) {
      return truncateText(text, 180);
    }
  }
  return modelTraceSummaryFromInput(fallbackBody);
}

function buildNormalizedRequestBody(body, messages) {
  if (!body || typeof body !== 'object') {
    return null;
  }

  const normalized = { ...body };
  if (Array.isArray(messages) && messages.length > 0) {
    normalized.messages = messages.map((entry, index) => ({
      index,
      role: String(entry?.role || 'unknown'),
      text: String(entry?.text || '')
    }));
  }
  return normalized;
}

function isToolContextInputItemType(value) {
  const type = String(value || '').trim();
  if (!type) {
    return false;
  }

  if (type === 'message' || type === 'input_text' || type === 'input_image' || type === 'input_file') {
    return false;
  }

  if (
    type === 'function_call_output' ||
    type === 'computer_call_output' ||
    type === 'tool_output' ||
    type === 'tool_result' ||
    type === 'web_search_call' ||
    type === 'file_search_call' ||
    type === 'mcp_call' ||
    type === 'mcp_tool_call'
  ) {
    return true;
  }

  return /(?:^|_)(tool|search|call|output|result)(?:_|$)/.test(type);
}

function summarizeRequestInputItem(entry, index) {
  if (!entry || typeof entry !== 'object') {
    return {
      index,
      type: typeof entry,
      role: '',
      call_id: null,
      summary: truncateText(String(entry ?? ''), 240),
      is_tool_context: false
    };
  }

  const type = String(entry.type || '').trim();
  const role = String(entry.role || entry.author || '').trim();
  return {
    index,
    type: type || 'message',
    role,
    call_id: entry.call_id || entry.id || null,
    summary: truncateText(extractReadableText(entry) || safeJsonStringify(entry, ''), 240),
    is_tool_context: isToolContextInputItemType(type)
  };
}

function deriveRequestProtocol(body) {
  if (!body || typeof body !== 'object') {
    return {
      previous_response_id: null,
      request_phase: 'initial',
      input_item_count: 0,
      input_item_types: [],
      input_items: [],
      tool_context_count: 0,
      context_mode: 'unknown',
      protocol_note: 'No request body captured.'
    };
  }

  const previousResponseId =
    body.previous_response_id ||
    body.request?.previous_response_id ||
    body.body?.previous_response_id ||
    null;
  const inputArray = Array.isArray(body.input)
    ? body.input
    : Array.isArray(body.request?.input)
      ? body.request.input
      : Array.isArray(body.body?.input)
        ? body.body.input
        : [];
  const inputItems = inputArray.slice(0, 20).map((entry, index) => summarizeRequestInputItem(entry, index));
  const toolContextItems = inputItems.filter((entry) => entry.is_tool_context);

  let contextMode = 'inline_user_messages';
  let protocolNote = 'Model request carries inline user/context messages.';
  if (previousResponseId && toolContextItems.length > 0) {
    contextMode = 'previous_response_with_inline_tool_context';
    protocolNote = `Continuation request reuses previous_response_id ${previousResponseId} and also carries ${toolContextItems.length} inline tool context item(s).`;
  } else if (previousResponseId) {
    contextMode = 'previous_response_reference';
    protocolNote = `Continuation request reuses previous_response_id ${previousResponseId}; tool context is referenced from the prior response instead of being resent inline.`;
  } else if (toolContextItems.length > 0) {
    contextMode = 'inline_tool_context';
    protocolNote = `Request carries ${toolContextItems.length} inline tool context item(s).`;
  } else if (inputItems.length === 0) {
    contextMode = 'empty_input';
    protocolNote = 'Request does not include inline input items.';
  }

  return {
    previous_response_id: previousResponseId,
    request_phase: previousResponseId ? 'continuation' : 'initial',
    input_item_count: inputArray.length,
    input_item_types: inputItems.map((entry) => entry.type).filter(Boolean),
    input_items: inputItems,
    tool_context_count: toolContextItems.length,
    context_mode: contextMode,
    protocol_note: protocolNote
  };
}

function parseUrlPathname(value) {
  try {
    return new URL(String(value || ''), 'http://localhost').pathname || '';
  } catch {
    return String(value || '');
  }
}

function isCodexGatewayResponsesUrl(value) {
  return String(value || '').includes('/backend-api/codex/responses');
}

function isResponsesApiUrl(value) {
  const pathname = parseUrlPathname(value);
  return pathname === '/v1/responses' || pathname.startsWith('/v1/responses/');
}

function isChatCompletionsApiUrl(value) {
  const pathname = parseUrlPathname(value);
  return pathname === '/v1/chat/completions' || pathname.startsWith('/v1/chat/completions/');
}

function parseSseJsonEvents({ body_text, body_truncated }) {
  const events = [];
  if (typeof body_text === 'string') {
    // Accept a final JSON record at normal HTTP EOF, never at a capture cutoff.
    const parsed = parseSseChunkBuffer(body_truncated ? body_text : body_text + '\n\n');
    for (const data of parsed.events) {
      if (data.trim() === '[DONE]') return { events, done: true };
      const entry = safeJsonParse(data);
      if (entry.ok && entry.value && typeof entry.value === 'object') events.push(entry.value);
    }
  }
  return { events, done: false };
}

function buildRequestInputItemsFromMessages(messages = []) {
  return (Array.isArray(messages) ? messages : []).map((entry, index) => {
    const role = String(entry?.role || 'unknown');
    return {
      index,
      type: `message:${role}`,
      role,
      call_id: null,
      summary: truncateText(String(entry?.text || ''), 240),
      is_tool_context: role === 'tool'
    };
  });
}

function deriveChatRequestProtocol(body, normalizedMessages) {
  const inputItems = buildRequestInputItemsFromMessages(normalizedMessages);
  const toolContextItems = inputItems.filter((entry) => entry.is_tool_context);
  const phase = toolContextItems.length > 0 ? 'continuation' : 'initial';
  const contextMode = toolContextItems.length > 0 ? 'messages_array_with_tool_context' : 'messages_array';
  const protocolNote =
    toolContextItems.length > 0
      ? `Chat Completions request carries ${toolContextItems.length} tool-context message(s) inline inside messages[].`
      : 'Chat Completions request carries the full conversation inside messages[].';

  return {
    previous_response_id: null,
    request_phase: phase,
    input_item_count: inputItems.length,
    input_item_types: inputItems.map((entry) => entry.type),
    input_items: inputItems,
    tool_context_count: toolContextItems.length,
    context_mode: contextMode,
    protocol_note: protocolNote
  };
}

function extractChatToolCalls(message) {
  if (!message || typeof message !== 'object') {
    return [];
  }

  const calls = [];
  if (Array.isArray(message.tool_calls)) {
    for (const entry of message.tool_calls) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const fn = entry.function || {};
      calls.push({
        id: entry.id || null,
        type: entry.type || 'function_call',
        status: 'completed',
        name: fn.name || entry.name || null,
        arguments: fn.arguments || entry.arguments || null
      });
    }
  }

  if (message.function_call && typeof message.function_call === 'object') {
    calls.push({
      id: message.function_call.id || null,
      type: 'function_call',
      status: 'completed',
      name: message.function_call.name || null,
      arguments: message.function_call.arguments || null
    });
  }

  return calls;
}

function extractChatMessageText(message) {
  if (!message || typeof message !== 'object') {
    return '';
  }
  return extractReadableText(message.content ?? '');
}

function buildChatCompletionsRequestEvent(sourceEvent, body, { runId, nextSeq }) {
  const messageBody = sourceEvent.message_body || extractMessageBody(body) || null;
  const model = body.model || messageBody?.model || null;
  const normalizedMessages = Array.isArray(messageBody?.messages) ? messageBody.messages : [];
  const protocol = deriveChatRequestProtocol(body, normalizedMessages);
  const toolCount = Array.isArray(body.tools) ? body.tools.length : 0;
  return [
    buildDerivedEvent({
      runId,
      nextSeq,
      category: 'request',
      type: 'model.request',
      summary: model ? `Model request -> ${model}` : 'Model request',
      sourceEvent,
      payload: {
        protocol_family: 'chat_completions',
        transport: 'http',
        model,
        request_body: body,
        normalized_request: buildNormalizedRequestBody(body, normalizedMessages),
        input_preview: summarizeNormalizedMessages(normalizedMessages, body),
        tool_count: toolCount,
        normalized_messages: normalizedMessages,
        raw_input_count: null,
        previous_response_id: protocol.previous_response_id,
        request_phase: protocol.request_phase,
        input_item_count: protocol.input_item_count,
        input_item_types: protocol.input_item_types,
        input_items: protocol.input_items,
        tool_context_count: protocol.tool_context_count,
        context_mode: protocol.context_mode,
        protocol_note: protocol.protocol_note
      },
      message_body: messageBody
    })
  ];
}

function buildResponsesRequestEvent(sourceEvent, body, { runId, nextSeq, protocolFamily = 'responses_api', transport = 'http' }) {
  const messageBody = sourceEvent.message_body || extractMessageBody(body) || null;
  const model = body.model || messageBody?.model || null;
  const toolCount = Array.isArray(body.tools) ? body.tools.length : 0;
  const normalizedMessages = Array.isArray(messageBody?.messages) ? messageBody.messages : [];
  const protocol = deriveRequestProtocol(body);
  if (body.generate === false) {
    protocol.request_phase = 'setup';
    protocol.context_mode = 'setup_prewarm';
    protocol.protocol_note =
      'Setup/prewarm request. No inline user input is present yet; a later request in the same turn may carry the actual user prompt or continue from this setup state.';
  }

  return [
    buildDerivedEvent({
      runId,
      nextSeq,
      category: 'request',
      type: 'model.request',
      summary: model ? `Model request -> ${model}` : 'Model request',
      sourceEvent,
      payload: {
        protocol_family: protocolFamily,
        transport,
        model,
        request_body: body,
        normalized_request: buildNormalizedRequestBody(body, normalizedMessages),
        input_preview: summarizeNormalizedMessages(normalizedMessages, body),
        tool_count: toolCount,
        normalized_messages: normalizedMessages,
        raw_input_count: Array.isArray(body.input) ? body.input.length : null,
        previous_response_id: protocol.previous_response_id,
        request_phase: protocol.request_phase,
        input_item_count: protocol.input_item_count,
        input_item_types: protocol.input_item_types,
        input_items: protocol.input_items,
        tool_context_count: protocol.tool_context_count,
        context_mode: protocol.context_mode,
        protocol_note: protocol.protocol_note
      },
      message_body: messageBody
    })
  ];
}

function buildToolDerivedEvent(sourceEvent, body, { runId, nextSeq, item, protocolFamily, transport, responseId = null, outputSource = 'output_item.done' }) {
  const itemType = String(item?.type || 'tool');
  const summary = extractReadableText(item) || `Tool call completed: ${itemType}`;
  return buildDerivedEvent({
    runId,
    nextSeq,
    category: 'tool',
    type: 'model.tool_call',
    summary: truncateText(summary, 180),
    sourceEvent,
    payload: {
      protocol_family: protocolFamily,
      transport,
      response_id: responseId,
      output_source: outputSource,
      item_id: item?.id || null,
      item_type: itemType,
      item
    }
  });
}

function buildResponseCompletedEvent(sourceEvent, response, { runId, nextSeq, usage = null, protocolFamily, transport }) {
  return buildDerivedEvent({
    runId,
    nextSeq,
    category: 'response',
    type: 'model.response.completed',
    summary: `Model response completed${response?.model ? ` -> ${response.model}` : ''}`,
    sourceEvent,
    payload: {
      protocol_family: protocolFamily,
      transport,
      response_id: response?.id || sourceEvent.response_id || null,
      status: response?.status || null,
      model: response?.model || null,
      response
    },
    usage
  });
}

function deriveResponsesBodyEvents(sourceEvent, body, { runId, nextSeq, direction = 'server_to_client', protocolFamily = 'responses_api', transport = 'http' }) {
  const type = body?.type;
  if (!type) {
    return [];
  }

  if (direction === 'client_to_server' && type === 'response.create') {
    return buildResponsesRequestEvent(sourceEvent, body, { runId, nextSeq, protocolFamily, transport });
  }

  if (direction !== 'server_to_client') {
    return [];
  }

  const responseId = body.response_id || body.response?.id || sourceEvent.response_id || null;
  if (type === 'response.created') {
    return [buildDerivedEvent({ runId, nextSeq, category: 'response', type: 'model.response.started',
      summary: 'Model response started', sourceEvent,
      payload: { protocol_family: protocolFamily, transport, response_id: responseId }
    })];
  }

  if (type === 'response.output_text.delta' || type === 'response.output_text.done') {
    const done = type === 'response.output_text.done';
    const text = done ? body.text : body.delta;
    if (typeof text !== 'string') return [];
    return [
      buildDerivedEvent({
        runId,
        nextSeq,
        category: 'response',
        type: done ? 'model.response.message' : 'model.response.delta',
        summary: truncateText(text || 'Model text', 180),
        sourceEvent,
        payload: {
          protocol_family: protocolFamily,
          transport,
          response_id: responseId,
          item_id: body.item_id || null,
          output_index: body.output_index,
          content_index: body.content_index,
          // Text parts are not native output_item.done evidence.
          ...(done ? { text, output_source: 'output_text.done' } : { delta: text })
        }
      })
    ];
  }

  if (type === 'response.output_item.done' && body.item?.type === 'message') {
    const text = assistantMessageText(body.item);
    return [
      buildDerivedEvent({
        runId,
        nextSeq,
        category: 'response',
        type: 'model.response.message',
        summary: truncateText(text || 'Model message', 180),
        sourceEvent,
        payload: {
          protocol_family: protocolFamily,
          transport,
          response_id: responseId,
          item_id: body.item?.id || null,
          output_index: body.output_index,
          message: body.item,
          output_source: 'output_item.done',
          text
        }
      })
    ];
  }

  if (type === 'response.output_item.done' && isToolLikeResponseItem(body.item?.type)) {
    return [
      buildToolDerivedEvent(sourceEvent, body, {
        runId,
        nextSeq,
        item: body.item,
        protocolFamily,
        transport,
        responseId
      })
    ];
  }

  const terminal = type === 'response.completed' || type === 'response.done';
  if (terminal && !['failed', 'cancelled', 'incomplete'].includes(body.response?.status)) {
    const usage = extractUsage(body) || sourceEvent.usage || null;
    const response = body.response || {};
    return [buildResponseCompletedEvent({ ...sourceEvent, response_id: responseId }, response, { runId, nextSeq, usage, protocolFamily, transport })];
  }

  if (type === 'response.output_item.done' && body.item) {
    return [buildDerivedEvent({ runId, nextSeq, category: 'response', type: 'model.response.item',
      summary: `Model output: ${body.item.type || 'unknown'}`, sourceEvent,
      payload: { protocol_family: protocolFamily, transport, response_id: responseId, output_source: 'output_item.done', item: body.item }
    })];
  }

  if (terminal || type === 'error' || type === 'response.failed' || type === 'response.cancelled' || type === 'response.incomplete') {
    return [
      buildDerivedEvent({
        runId,
        nextSeq,
        category: 'error',
        type: 'model.response.error',
        summary: String(body.error?.message || body.response?.error?.message || body.response?.incomplete_details?.reason || body.message || sourceEvent.summary || 'Model response error'),
        sourceEvent,
        payload: {
          protocol_family: protocolFamily,
          transport,
          response_id: responseId,
          response: body.response || null,
          status: body.response?.status || null,
          error: body
        }
      })
    ];
  }

  return [];
}

function deriveResponsesFinalBodyEvents(sourceEvent, body, { runId, nextSeq, protocolFamily = 'responses_api', transport = 'http' }) {
  if (['failed', 'cancelled', 'incomplete'].includes(body?.status)) {
    return deriveResponsesBodyEvents(sourceEvent, { type: 'response.' + body.status, response: body },
      { runId, nextSeq, protocolFamily, transport });
  }
  if (!body || typeof body !== 'object' || !Array.isArray(body.output)) {
    return [];
  }

  const events = [];
  for (const [output_index, item] of body.output.entries()) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    if (item.type === 'message') {
      const text = assistantMessageText(item);
      if (text) {
        events.push(
          buildDerivedEvent({
            runId,
            nextSeq,
            category: 'response',
            type: 'model.response.message',
            summary: truncateText(text, 180),
            sourceEvent,
            payload: {
              protocol_family: protocolFamily,
              transport,
              response_id: body.id || null,
              item_id: item.id || null,
              output_index,
              message: item,
              output_source: 'response.output',
              text
            }
          })
        );
      }
      continue;
    }
    if (isToolLikeResponseItem(item.type)) {
      events.push(
        buildToolDerivedEvent(sourceEvent, body, {
          runId,
          nextSeq,
          item,
          protocolFamily,
          transport,
          responseId: body.id || null,
          outputSource: 'response.output'
        })
      );
    }
  }

  events.push(buildResponseCompletedEvent(sourceEvent, body, {
    runId,
    nextSeq,
    usage: sourceEvent.usage || extractUsage(body),
    protocolFamily,
    transport
  }));
  return events;
}

function buildChatResponseEventsFromMessage(sourceEvent, message, { runId, nextSeq, responseId = null, model = null, finishReason = null, protocolFamily = 'chat_completions', transport = 'http', complete = true }) {
  const events = [];
  for (const toolCall of complete ? extractChatToolCalls(message) : []) {
    events.push(
      buildDerivedEvent({
        runId,
        nextSeq,
        category: 'tool',
        type: 'model.tool_call',
        summary: truncateText(toolCall.name || extractReadableText(toolCall) || 'Tool call', 180),
        sourceEvent,
        payload: {
          protocol_family: protocolFamily,
          transport,
          response_id: responseId,
          item_id: toolCall.id || null,
          item_type: 'function_call',
          item: {
            id: toolCall.id || null,
            type: 'function_call',
            status: 'completed',
            name: toolCall.name || null,
            arguments: toolCall.arguments || null
          }
        }
      })
    );
  }

  const text = extractChatMessageText(message);
  if (text) {
    events.push(
      buildDerivedEvent({
        runId,
        nextSeq,
        category: 'response',
        type: 'model.response.message',
        summary: truncateText(text, 180),
        sourceEvent,
        payload: {
          protocol_family: protocolFamily,
          transport,
          response_id: responseId,
          message,
          text
        }
      })
    );
  }

  if (!complete) return events;
  events.push(
    buildDerivedEvent({
      runId,
      nextSeq,
      category: 'response',
      type: 'model.response.completed',
      summary: `Model response completed${model ? ` -> ${model}` : ''}`,
      sourceEvent,
      payload: {
        protocol_family: protocolFamily,
        transport,
        response_id: responseId,
        status: finishReason || 'completed',
        model,
        response: {
          id: responseId,
          model,
          status: finishReason || 'completed',
          message
        }
      },
      usage: sourceEvent.usage || null
    })
  );

  return events;
}

function aggregateChatCompletionStream(events = []) {
  const state = {
    id: null,
    model: null,
    message: {
      role: 'assistant',
      content: ''
    },
    toolCalls: new Map(),
    finishReason: null,
    error: null,
    hasChoice: false
  };

  for (const event of events) {
    if (!event || typeof event !== 'object') {
      continue;
    }
    if (event.error) {
      state.error = event;
      break;
    }
    state.id = event.id || state.id;
    state.model = event.model || state.model;
    for (const choice of Array.isArray(event.choices) ? event.choices : []) {
      // Match the non-streaming view: alternatives are not consecutive deltas.
      if (!choice || (choice.index ?? 0) !== 0 || state.finishReason) continue;
      state.hasChoice = true;
      const delta = choice.delta || {};
      if (typeof delta.role === 'string' && delta.role.trim()) {
        state.message.role = delta.role.trim();
      }
      if (typeof delta.content === 'string') {
        state.message.content += delta.content;
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const entry of delta.tool_calls) {
          if (!entry) continue;
          const key = Number.isFinite(entry.index) ? entry.index : entry.id || state.toolCalls.size;
          const existing = state.toolCalls.get(key) || {
            id: entry.id || null,
            type: entry.type || 'function_call',
            function: { name: '', arguments: '' }
          };
          existing.id = entry.id || existing.id;
          existing.type = entry.type || existing.type;
          if (entry.function && typeof entry.function === 'object') {
            existing.function.name = `${existing.function.name || ''}${entry.function.name || ''}`;
            existing.function.arguments = `${existing.function.arguments || ''}${entry.function.arguments || ''}`;
          }
          state.toolCalls.set(key, existing);
        }
      }
      if (choice.finish_reason) {
        state.finishReason = choice.finish_reason;
      }
    }
  }

  const message = {
    role: state.message.role || 'assistant',
    content: state.message.content,
    tool_calls: [...state.toolCalls.values()]
  };

  return {
    id: state.id,
    model: state.model,
    error: state.error,
    hasChoice: state.hasChoice,
    finishReason: state.finishReason,
    message
  };
}

function deriveChatCompletionsResponseEvents(sourceEvent, body, { runId, nextSeq, protocolFamily = 'chat_completions', transport = 'http' }) {
  if (!body || typeof body !== 'object') {
    return [];
  }

  const choices = Array.isArray(body.choices) ? body.choices : [];
  if (!choices.length) {
    return [];
  }

  const events = [];
  for (const choice of choices) {
    if (choice?.message && typeof choice.message === 'object') {
      events.push(
        ...buildChatResponseEventsFromMessage(sourceEvent, choice.message, {
          runId,
          nextSeq,
          responseId: body.id || null,
          model: body.model || null,
          finishReason: choice.finish_reason || body.object || 'completed',
          protocolFamily,
          transport
        })
      );
      break;
    }
  }

  return events;
}

function isToolLikeResponseItem(value) {
  const type = String(value || '').trim();
  if (!type) {
    return false;
  }

  if (type === 'message' || type === 'agent_message' || type === 'reasoning') {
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

function buildDerivedEvent({
  runId,
  nextSeq,
  category,
  type,
  summary,
  sourceEvent,
  payload = {},
  usage = null,
  message_body = null
}) {
  const seq = nextSeq();
  const event = {
    id: `local-${runId}-${seq}`,
    runId,
    seq,
    timestamp: sourceEvent?.timestamp || isoNow(),
    stream: 'system',
    category,
    type,
    summary,
    payload: {
      source_event_id: sourceEvent?.id || null,
      ...(sourceEvent?.sse_index != null ? { sse_index: sourceEvent.sse_index } : {}),
      transport_request_id: sourceEvent?.request_id || null,
      connection_id: sourceEvent?.connection_id || null,
      thread_id: sourceEvent?.thread_id || null,
      turn_id: sourceEvent?.turn_id || null,
      phase: sourceEvent?.phase || null,
      retry_attempt: Number(sourceEvent?.headers?.['x-stainless-retry-count']) || 0,
      gateway_url: sourceEvent?.url || null,
      ...payload
    }
  };

  if (usage) {
    event.usage = usage;
  }

  if (message_body) {
    event.message_body = message_body;
  }

  return event;
}

export function deriveModelTraceEvents(sourceEvent, { runId = 0, nextSeq = () => 1 } = {}) {
  if (!sourceEvent || sourceEvent.category !== 'network') {
    return [];
  }

  if (sourceEvent.type === 'network.ws.frame' && (isCodexGatewayResponsesUrl(sourceEvent.url || '') || isResponsesApiUrl(sourceEvent.url || ''))) {
    const body = sourceEvent.body_json;
    if (!body || typeof body !== 'object') {
      return [];
    }
    return deriveResponsesBodyEvents(sourceEvent, body, {
      runId,
      nextSeq,
      direction: sourceEvent.direction,
      protocolFamily: isCodexGatewayResponsesUrl(sourceEvent.url || '') ? 'codex_gateway_responses' : 'responses_api',
      transport: 'ws'
    });
  }

  if (sourceEvent.type === 'network.request') {
    const body = sourceEvent.body_json;
    if (!body || typeof body !== 'object') {
      return [];
    }

    if (isResponsesApiUrl(sourceEvent.url || '') || isCodexGatewayResponsesUrl(sourceEvent.url || '')) {
      return buildResponsesRequestEvent(sourceEvent, body, {
        runId,
        nextSeq,
        protocolFamily: 'responses_api',
        transport: 'http'
      });
    }

    if (isChatCompletionsApiUrl(sourceEvent.url || '')) {
      return buildChatCompletionsRequestEvent(sourceEvent, body, {
        runId,
        nextSeq
      });
    }
  }

  if (sourceEvent.type === 'network.response') {
    if (sourceEvent.status >= 400) {
      const error = sourceEvent.body_json?.error || {message: sourceEvent.body_preview || sourceEvent.summary};
      return [buildDerivedEvent({runId,nextSeq,sourceEvent,type:'model.response.error',category:'error',
        summary:truncateText(error.message || sourceEvent.summary,240),payload:{error,status:sourceEvent.status}})];
    }
    if (isResponsesApiUrl(sourceEvent.url || '') || isCodexGatewayResponsesUrl(sourceEvent.url || '')) {
      const body = sourceEvent.body_json;
      if (body && typeof body === 'object') {
        if (typeof body.type === 'string' && body.type.trim()) {
          return deriveResponsesBodyEvents(sourceEvent, body, {
            runId,
            nextSeq,
            direction: 'server_to_client',
            protocolFamily: 'responses_api',
            transport: 'http'
          });
        }
        return deriveResponsesFinalBodyEvents(sourceEvent, body, {
          runId,
          nextSeq,
          protocolFamily: 'responses_api',
          transport: 'http'
        });
      }

      const { events } = parseSseJsonEvents(sourceEvent);
      const derived = [];
      for (const [sse_index, eventBody] of events.entries()) {
        const next = deriveResponsesBodyEvents({ ...sourceEvent, sse_index }, eventBody, {
          runId, nextSeq, transport: 'http-sse'
        });
        derived.push(...next);
        if (next.some((e) => e.type === 'model.response.completed' || e.type === 'model.response.error')) break;
      }
      return derived;
    }

    if (isChatCompletionsApiUrl(sourceEvent.url || '')) {
      const body = sourceEvent.body_json;
      if (body && typeof body === 'object') {
        return deriveChatCompletionsResponseEvents(sourceEvent, body, {
          runId,
          nextSeq,
          protocolFamily: 'chat_completions',
          transport: 'http'
        });
      }

      const { events: sseEvents, done } = parseSseJsonEvents(sourceEvent);
      if (sseEvents.length > 0) {
        const aggregated = aggregateChatCompletionStream(sseEvents);
        const events = buildChatResponseEventsFromMessage({...sourceEvent,usage:extractUsage(sseEvents.findLast(e=>e.usage))}, aggregated.message, {
          runId,
          nextSeq,
          responseId: aggregated.id || null,
          model: aggregated.model || null,
          complete: aggregated.hasChoice && !aggregated.error && Boolean(done || aggregated.finishReason),
          finishReason: aggregated.finishReason || 'completed',
          protocolFamily: 'chat_completions',
          transport: 'http-sse'
        });
        if (aggregated.error) {
          events.push(...deriveResponsesBodyEvents(sourceEvent, {
            ...aggregated.error, type: 'error', response_id: aggregated.id
          }, { runId, nextSeq, protocolFamily: 'chat_completions', transport: 'http-sse' }));
        }
        return events;
      }
    }
  }

  return [];
}
