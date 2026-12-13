import express from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import { accessSync, statSync, constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { isLikelyTaskText } from './live/command.js';
import { TerminalSession, inspectWorkspace, mirrorWorkspace } from './live/terminal-session.js';
import { accumulateCodexStats, createCodexEventParser, defaultCodexStats } from './live/codex-events.js';
import { DirectBackendProxy, extractMessageBody, injectCodexBaseUrl, parseSseChunkBuffer, safeJsonStringify } from './live/direct-proxy.js';
import { DEFAULT_MAX_BODY_BYTES, DEFAULT_MAX_WS_BYTES, DEFAULT_MAX_JSON_BYTES } from './live/proxy/constants.js';
import { readLocalModels } from './live/local-models.js';
import { resolveCodexBinary } from './live/codex-binary.js';
import { createNativeContextReader } from './live/native-context.js';
import { retainCaptureEvent, isContextEvidence } from '../public/capture-retention.js';
import { openCaptureStore } from './live/capture-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const publicDir = path.resolve(projectRoot, 'public');
const defaultCodexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const defaultCodexConfigPath = path.join(defaultCodexHome, 'config.toml');

function safeJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

function send(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }

  ws.send(JSON.stringify(payload));
}

function shellArg(text) {
  return `'${String(text || '').replace(/'/g, `'"'"'`)}'`;
}

function isoNow() {
  return new Date().toISOString();
}

function truncateText(text, limit = 160) {
  const value = String(text || '');
  if (value.length <= limit) {
    return value;
  }
  return `${value.slice(0, limit)}...`;
}

export function parseCodexConfigDefaults(text) {
  const defaults = {
    model: null,
    model_reasoning_effort: null
  };

  let inSection = false;
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    if (trimmed.startsWith('[')) {
      inSection = true;
      continue;
    }
    if (inSection) {
      continue;
    }
    const window = trimmed.match(/^model_context_window\s*=\s*\+?([1-9](?:_?\d)*)\s*(?:#.*)?$/);
    if (window) {
      const tokens = Number(window[1].replaceAll('_', ''));
      if (Number.isSafeInteger(tokens)) defaults.model_context_window = tokens;
      continue;
    }
    const match = trimmed.match(/^([A-Za-z0-9_.-]+)\s*=\s*"([^"]*)"$/);
    if (!match) {
      continue;
    }
    const key = match[1];
    const value = match[2].trim() || null;
    if (key === 'model') {
      defaults.model = value;
    } else if (key === 'model_reasoning_effort') {
      defaults.model_reasoning_effort = value;
    }
  }

  return defaults;
}

async function readCodexConfigDefaults(configPath = defaultCodexConfigPath) {
  try {
    const text = await fs.readFile(configPath, 'utf8');
    return {
      ...parseCodexConfigDefaults(text),
      source: configPath
    };
  } catch {
    return {
      model: null,
      model_reasoning_effort: null,
      source: configPath
    };
  }
}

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

function parseSseJsonEvents(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return [];
  }
  const parsed = parseSseChunkBuffer(`${text}\n\n`);
  return parsed.events
    .map((entry) => String(entry || '').trim())
    .filter((entry) => entry && entry !== '[DONE]')
    .map((entry) => safeJsonParse(entry))
    .filter((entry) => entry.ok && entry.value && typeof entry.value === 'object')
    .map((entry) => entry.value);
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
      response_id: response?.id || null,
      status: response?.status || null,
      model: response?.model || null,
      response
    },
    usage
  });
}

function deriveResponsesBodyEvents(sourceEvent, body, { runId, nextSeq, direction = 'server_to_client', protocolFamily = 'responses_api', transport = 'http' }) {
  const type = String(body?.type || '');
  if (!type) {
    return [];
  }

  if (direction === 'client_to_server' && type === 'response.create') {
    return buildResponsesRequestEvent(sourceEvent, body, { runId, nextSeq, protocolFamily, transport });
  }

  if (direction !== 'server_to_client') {
    return [];
  }

  if (type === 'response.created') {
    return [buildDerivedEvent({ runId, nextSeq, category: 'response', type: 'model.response.started',
      summary: 'Model response started', sourceEvent,
      payload: { protocol_family: protocolFamily, transport, response_id: body.response?.id || null }
    })];
  }

  if (type === 'response.output_text.delta') {
    return [
      buildDerivedEvent({
        runId,
        nextSeq,
        category: 'response',
        type: 'model.response.delta',
        summary: truncateText(body.delta || 'delta', 180),
        sourceEvent,
        payload: {
          protocol_family: protocolFamily,
          transport,
          response_id: body.response_id || null,
          item_id: body.item_id || null,
          delta: body.delta || ''
        }
      })
    ];
  }

  if (type === 'response.output_item.done' && body.item?.type === 'message') {
    const text = extractReadableText(body.item);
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
          response_id: body.response_id || null,
          item_id: body.item?.id || null,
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
        responseId: body.response_id || null
      })
    ];
  }

  if (type === 'response.completed') {
    const usage = sourceEvent.usage || null;
    const response = body.response || {};
    return [buildResponseCompletedEvent(sourceEvent, response, { runId, nextSeq, usage, protocolFamily, transport })];
  }

  if (type === 'response.output_item.done' && body.item) {
    return [buildDerivedEvent({ runId, nextSeq, category: 'response', type: 'model.response.item',
      summary: `Model output: ${body.item.type || 'unknown'}`, sourceEvent,
      payload: { protocol_family: protocolFamily, transport, response_id: body.response_id || null, output_source: 'output_item.done', item: body.item }
    })];
  }

  if (type === 'error' || type === 'response.failed' || type === 'response.incomplete') {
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
          response_id: body.response_id || body.response?.id || null,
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
  if (!body || typeof body !== 'object' || !Array.isArray(body.output)) {
    return [];
  }

  const events = [];
  for (const item of body.output) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    if (item.type === 'message') {
      const text = extractReadableText(item);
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
    usage: sourceEvent.usage || null,
    protocolFamily,
    transport
  }));
  return events;
}

function buildChatResponseEventsFromMessage(sourceEvent, message, { runId, nextSeq, responseId = null, model = null, finishReason = null, protocolFamily = 'chat_completions', transport = 'http' }) {
  const events = [];
  for (const toolCall of extractChatToolCalls(message)) {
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
    finishReason: null
  };

  for (const event of events) {
    if (!event || typeof event !== 'object') {
      continue;
    }
    state.id = event.id || state.id;
    state.model = event.model || state.model;
    for (const choice of Array.isArray(event.choices) ? event.choices : []) {
      const delta = choice.delta || {};
      if (typeof delta.role === 'string' && delta.role.trim()) {
        state.message.role = delta.role.trim();
      }
      if (typeof delta.content === 'string') {
        state.message.content += delta.content;
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const entry of delta.tool_calls) {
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
      transport_request_id: sourceEvent?.request_id || null,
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

      const sseEvents = parseSseJsonEvents(sourceEvent.body_text || '');
      if (sseEvents.length > 0) {
        return sseEvents.flatMap((eventBody) =>
          deriveResponsesBodyEvents(sourceEvent, eventBody, {
            runId,
            nextSeq,
            direction: 'server_to_client',
            protocolFamily: 'responses_api',
            transport: 'http-sse'
          })
        );
      }
      return [];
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

      const sseEvents = parseSseJsonEvents(sourceEvent.body_text || '');
      if (sseEvents.length > 0) {
        const aggregated = aggregateChatCompletionStream(sseEvents);
        return buildChatResponseEventsFromMessage(sourceEvent, aggregated.message, {
          runId,
          nextSeq,
          responseId: aggregated.id || null,
          model: aggregated.model || null,
          finishReason: aggregated.finishReason || 'completed',
          protocolFamily: 'chat_completions',
          transport: 'http-sse'
        });
      }
    }
  }

  return [];
}

function appendSkipGitRepoCheck(command) {
  const source = String(command || '');
  if (!source.trim()) {
    return source;
  }

  if (source.includes('--skip-git-repo-check')) {
    return source;
  }

  return `${source} --skip-git-repo-check`;
}

export function resolveRequestedModel(model, defaultModel = '') {
  const requested = typeof model === 'string' ? model.trim() : '';
  if (requested) {
    return requested;
  }
  return typeof defaultModel === 'string' ? defaultModel.trim() : '';
}

function validateNativeTask(message) {
  if (message.conversation || message.compact_request || message.slash_command === '/compact') {
    throw new Error('Legacy context replay is disabled. Refresh the viewer and start a native Codex conversation; history must be managed by Codex, not prompt text.');
  }
  if (message.thread_id != null && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(message.thread_id)) {
    throw new Error('Invalid native Codex thread ID. Refusing to start a replacement conversation.');
  }
}

function buildResolvedTaskPrompt(message) {
  const attachments = normalizeSessionAttachments(message?.attachments);
  const explicit = String(message?.command || '').trim();
  const taskInput = String(message?.task || '').trim();
  const sourceTask = taskInput || (explicit && isLikelyTaskText(explicit) ? explicit : '');
  if (!sourceTask && !attachments.length) {
    return '';
  }
  return buildTaskPromptWithAttachments(sourceTask, attachments.filter((attachment) => attachment.kind !== 'image'));
}

export function buildStartCommand(message, codexBin, options = {}) {
  validateNativeTask(message);
  const explicit = String(message.command || '').trim();
  const model = resolveRequestedModel(message?.model, options?.defaultModel);
  if (explicit) {
    if (!String(message.task || '').trim() && isLikelyTaskText(explicit)) {
      const prompt = buildResolvedTaskPrompt(message);
      let command = `${shellArg(codexBin || 'codex')} exec${message.thread_id ? ' resume' : ''} --json`;
      if (model) {
        command += ` -m ${shellArg(model)}`;
      }
      for (const image of normalizeSessionAttachments(message.attachments).filter((entry) => entry.kind === 'image')) command += ` --image ${shellArg(image.path)}`;
      command = `${appendSkipGitRepoCheck(command)} --`;
      if (message.thread_id) command += ` ${shellArg(message.thread_id)}`;
      command += ` ${shellArg(prompt)}`;
      return command;
    }
    return explicit;
  }

  const task = buildResolvedTaskPrompt(message);
  if (!task && !normalizeSessionAttachments(message.attachments).length) {
    return shellArg(codexBin || 'codex');
  }

  let command = `${shellArg(codexBin || 'codex')} exec${message.thread_id ? ' resume' : ''} --json`;
  if (model) {
    command += ` -m ${shellArg(model)}`;
  }
  for (const image of normalizeSessionAttachments(message.attachments).filter((entry) => entry.kind === 'image')) command += ` --image ${shellArg(image.path)}`;
  // --image is variadic. End options before the thread ID and prompt so neither
  // becomes an image path (and prompts beginning with '-' stay literal).
  command = `${appendSkipGitRepoCheck(command)} --`;
  if (message.thread_id) command += ` ${shellArg(message.thread_id)}`;
  command += ` ${shellArg(task)}`;
  return command;
}

function shouldCloseStdin(message, command) {
  if (message && message.closeStdin === true) {
    return true;
  }

  if (message && typeof message.task === 'string' && message.task.trim()) {
    return true;
  }

  const normalized = String(command || '').toLowerCase();
  if (normalized.includes(' exec ') && normalized.includes('--json')) {
    return true;
  }

  return false;
}

function buildProxyEnv(proxyStatus) {
  void proxyStatus;
  return {};
}

function selectWorkspaceCwd(value, fallbackCwd) {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }

  return fallbackCwd;
}

function normalizeWorkspaceRelative(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw === '.' || raw === './') {
    return '';
  }
  return raw.replaceAll('\\', '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

function resolveWorkspaceTarget(rootCwd, relative = '') {
  const root = path.resolve(String(rootCwd || process.cwd()));
  const normalizedRelative = normalizeWorkspaceRelative(relative);
  const target = path.resolve(root, normalizedRelative || '.');
  const distance = path.relative(root, target);
  if (distance.startsWith('..') || path.isAbsolute(distance)) {
    throw new Error('relative path escapes workspace root');
  }
  return {
    root,
    relative: normalizedRelative,
    target
  };
}

async function listWorkspaceDirectory(rootCwd, relative = '', { maxEntries = 300 } = {}) {
  const resolved = resolveWorkspaceTarget(rootCwd, relative);
  const stat = await fs.stat(resolved.target).catch((error) => {
    if (error?.code === 'ENOENT') {
      throw new Error(`path not found: ${resolved.target}`);
    }
    throw error;
  });

  if (!stat.isDirectory()) {
    throw new Error(`path is not a directory: ${resolved.target}`);
  }

  const dirents = await fs.readdir(resolved.target, { withFileTypes: true });
  const sorted = dirents
    .filter((entry) => entry.name !== '.DS_Store')
    .sort((left, right) => {
      const leftDir = left.isDirectory();
      const rightDir = right.isDirectory();
      if (leftDir !== rightDir) {
        return leftDir ? -1 : 1;
      }
      return left.name.localeCompare(right.name, 'en', { sensitivity: 'base' });
    });

  const limited = sorted.slice(0, Math.max(1, maxEntries));
  const entries = limited.map((entry) => {
    const entryRelative = normalizeWorkspaceRelative(path.posix.join(resolved.relative, entry.name));
    return {
      name: entry.name,
      type: entry.isDirectory() ? 'directory' : 'file',
      relative: entryRelative,
      path: path.join(resolved.root, entryRelative)
    };
  });

  return {
    root: resolved.root,
    relative: resolved.relative,
    path: resolved.target,
    entries,
    truncated: sorted.length > limited.length
  };
}

function sanitizeAttachmentName(value, fallback = 'attachment') {
  const base = path.basename(String(value || fallback).trim() || fallback);
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return cleaned || fallback;
}

function normalizeSessionAttachments(input) {
  if (!Array.isArray(input)) {
    return [];
  }

  return input
    .map((entry, index) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      const recordPath = typeof entry.path === 'string' ? entry.path.trim() : '';
      if (!recordPath) {
        return null;
      }
      const originalName = typeof entry.original_name === 'string' ? entry.original_name.trim() : '';
      const name = sanitizeAttachmentName(entry.name || originalName || path.basename(recordPath), `attachment-${index + 1}`);
      const kind = entry.kind === 'image' ? 'image' : 'file';
      const size = Number.isFinite(entry.size) ? Number(entry.size) : null;
      const mime_type = typeof entry.mime_type === 'string' ? entry.mime_type.trim() : '';
      return {
        id: typeof entry.id === 'string' ? entry.id : `attachment-${index + 1}`,
        name,
        original_name: originalName || name,
        kind,
        path: recordPath,
        size,
        mime_type
      };
    })
    .filter(Boolean);
}

function formatAttachmentSize(size) {
  const value = Number(size);
  if (!Number.isFinite(value) || value <= 0) {
    return '';
  }
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildTaskPromptWithAttachments(task, attachments = []) {
  const prompt = String(task || '').trim();
  const normalizedAttachments = normalizeSessionAttachments(attachments);
  if (!normalizedAttachments.length) {
    return prompt;
  }

  const attachmentLines = normalizedAttachments.map((attachment) => {
    const meta = [attachment.kind];
    if (attachment.mime_type) {
      meta.push(attachment.mime_type);
    }
    if (attachment.size) {
      const sizeText = formatAttachmentSize(attachment.size);
      if (sizeText) {
        meta.push(sizeText);
      }
    }
    return `- ${attachment.original_name || attachment.name} (${meta.join(', ')}): ${attachment.path}`;
  });

  return [
    prompt,
    '',
    'Attached local inputs for this request:',
    ...attachmentLines,
    '',
    'Use these local files directly when relevant. If an attachment is an image, inspect that image before answering.'
  ].join('\n');
}

function decodeAttachmentContent(file) {
  const base64 = file?.content_base64;
  if (typeof base64 !== 'string' || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw new Error('附件编码无效，请重新选择文件。');
  }
  const content = Buffer.from(base64, 'base64');
  if (content.toString('base64') !== base64) throw new Error('附件编码不完整，请重新上传。');
  return content;
}

export async function storeAttachments(files, { rootDir }) {
  const normalized = Array.isArray(files) ? files : [];
  if (!normalized.length) {
    return [];
  }
  if (normalized.length > 20) throw new Error('每批最多上传 20 个附件。');
  let total = 0;
  const decoded = normalized.map((file, index) => {
    const content = decodeAttachmentContent(file);
    total += content.byteLength;
    if (total > 20 * 1024 * 1024) throw new Error('每批附件合计不能超过 20 MB，请分批上传。');
    const originalName = String(file?.name || `attachment-${index + 1}`);
    const ext = path.extname(path.basename(originalName)).replace(/[^A-Za-z0-9.]/g, '').slice(0, 16);
    const stem = sanitizeAttachmentName(path.basename(originalName, path.extname(originalName)), 'attachment');
    const prefix = `${String(index + 1).padStart(2, '0')}-`;
    const name = `${prefix}${stem.slice(0, 140 - prefix.length - ext.length)}${ext}`;
    const pdf = content.subarray(0, 1024).includes(Buffer.from('%PDF-'));
    if (!pdf && (/\.pdf$/i.test(originalName) || file?.type === 'application/pdf')) {
      throw new Error(`${originalName} 不是可识别的 PDF 文件，请检查文件是否损坏或为空。`);
    }
    return { file, content, originalName, name, pdf };
  });

  const batchId = randomUUID();
  const batchDir = path.join(rootDir, batchId);
  await fs.mkdir(batchDir, { recursive: true, mode: 0o700 });

  const stored = [];
  try {
    for (const [index, { file, content, originalName, name: finalName, pdf }] of decoded.entries()) {
      const target = path.join(batchDir, finalName);
      await fs.writeFile(target, content, { mode: 0o600, flag: 'wx' });
      stored.push({
        id: `upload-${batchId}-${index + 1}`,
        batch_id: batchId,
        name: finalName,
        original_name: originalName,
        kind: !pdf && file?.kind === 'image' ? 'image' : 'file',
        path: target,
        size: content.byteLength,
        mime_type: pdf ? 'application/pdf' : typeof file?.type === 'string' ? file.type : '',
        delivery: !pdf && file?.kind === 'image' ? 'native-image' : 'local-path'
      });
    }
    await fs.writeFile(path.join(batchDir, 'manifest.json'), JSON.stringify({ created_at: isoNow(), attachments: stored }, null, 2), { mode: 0o600 });
    return stored;
  } catch (error) {
    await fs.rm(batchDir, { recursive: true, force: true });
    throw error;
  }
}

export function assertReadableAttachments(attachments = []) {
  if (!Array.isArray(attachments)) throw new Error('附件列表无效，请重新添加。');
  for (const attachment of attachments) {
    const name = String(attachment?.original_name || attachment?.name || '附件');
    try {
      if (!path.isAbsolute(attachment?.path || '') || !statSync(attachment.path).isFile()) throw new Error('not a file');
      accessSync(attachment.path, fsConstants.R_OK);
    } catch {
      throw new Error(`${name} 的本地文件已丢失或不可读，请移除后重新上传。任务未发送。`);
    }
  }
}

export async function startServer({ host = '127.0.0.1', port = 3789, options = {} } = {}) {
  const codexBin = resolveCodexBinary(options.codexBin);
  const app = express();
  const maxEvents = Number.parseInt(String(options.maxEvents || 3000), 10);
  const attachmentRoot = path.resolve(String(options.attachmentDir || path.join(os.tmpdir(), 'codex-viewer-inputs')));
  let systemDefaults = await readCodexConfigDefaults(String(options.configPath || defaultCodexConfigPath));

  let events = [];
  let stats = defaultCodexStats();
  let activeRunId = 0;
  let parser = null;
  let localEventSeq = 0;
  let nativeSession = null;
  let droppedEvents = 0;
  let droppedContextEvents = 0;
  let truncatedPayloads = 0;
  let decodeErrors = 0;
  const readNativeContext = createNativeContextReader(path.join(options.codexHome || defaultCodexHome, 'sessions'));
  let nativeContextKey = '';
  const captureStore = await openCaptureStore(options.captureFile);
  if (captureStore?.initial) {
    const saved = captureStore.initial;
    events = saved.events;
    activeRunId = events.reduce((max, event) => Math.max(max, Number(event.runId) || 0), Number(saved.runId) || 0);
    localEventSeq = events.reduce((max, event) => Math.max(max, Number(event.id.match(/^local-\d+-(\d+)$/)?.[1]) || 0), 0);
    stats = events.reduce(accumulateCodexStats, defaultCodexStats());
    nativeSession = saved.native_session || null;
    droppedEvents = Number(saved.capture?.dropped_events) || 0;
    // Older snapshots did not distinguish critical eviction. Keep it unknown.
    droppedContextEvents = saved.capture?.dropped_context_events ?? (droppedEvents ? null : 0);
    truncatedPayloads = Number(saved.capture?.truncated_payloads) || 0;
    decodeErrors = Number(saved.capture?.decode_errors) || 0;
  }

  function checkpointCapture() {
    captureStore?.schedule(() => ({ events, runId: activeRunId, native_session: nativeSession,
      capture: { dropped_events: droppedEvents, dropped_context_events: droppedContextEvents, truncated_payloads: truncatedPayloads, decode_errors: decodeErrors } }));
  }

  function captureStatus() {
    return { retained_events: events.length, dropped_events: droppedEvents, dropped_context_events: droppedContextEvents, truncated_payloads: truncatedPayloads, decode_errors: decodeErrors, max_events: maxEvents, context_retention: 'session', persistence: captureStore?.status() || { enabled: false } };
  }

  function resetTimeline(runId) {
    activeRunId = runId;
    parser = createCodexEventParser({
      runId,
      onEvent(event) {
        if (event.stream === 'stdout' && event.type === 'thread.started' && nativeSession?.run_id === runId) {
          const threadId = event.payload?.thread_id;
          if (typeof threadId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(threadId)) {
            if (nativeSession.thread_id && nativeSession.thread_id !== threadId) {
              terminal.stop();
              broadcast({ type: 'error', message: 'Codex returned a different thread ID. Stopped rather than silently replacing the requested session.' });
            } else {
              nativeSession = { ...nativeSession, thread_id: threadId };
              broadcast({ type: 'native.session', native_session: nativeSession });
            }
          }
        }
        pushEvent(event);
      }
    });
  }

  let proxyStatus = {
    enabled: false,
    error: null,
    upstream_state: 'unknown',
    upstream_error: null,
    upstream_error_code: null,
    upstream_error_at: null
  };

  const proxy = new DirectBackendProxy({
    host: '127.0.0.1',
    port: Number.parseInt(String(options.proxyPort ?? 0), 10),
    maxBodyBytes: Number.parseInt(String(options.proxyMaxBodyBytes || DEFAULT_MAX_BODY_BYTES), 10),
    maxWsBytes: Number.parseInt(String(options.proxyMaxWsBytes || DEFAULT_MAX_WS_BYTES), 10),
    maxJsonBytes: Number.parseInt(String(options.proxyMaxJsonBytes || DEFAULT_MAX_JSON_BYTES), 10),
    getRunId: () => activeRunId,
    onEvent(event) {
      pushEvent(event);
    },
    onError(error) {
      proxyStatus = {
        ...proxyStatus,
        error: error?.summary || error?.message || String(error || 'unknown proxy error')
      };
      broadcast({ type: 'proxy.status', proxy: proxyStatus });
    },
    onUpstreamStatus(status) {
      if (status?.state === 'ok') {
        proxyStatus = {
          ...proxyStatus,
          upstream_state: 'ok',
          upstream_error: null,
          upstream_error_code: null,
          upstream_error_at: status?.at || new Date().toISOString()
        };
      } else if (status?.state === 'error') {
        proxyStatus = {
          ...proxyStatus,
          upstream_state: 'error',
          upstream_error: status?.summary || status?.message || 'unknown upstream error',
          upstream_error_code: status?.code || null,
          upstream_error_at: status?.at || new Date().toISOString()
        };
      }
      broadcast({ type: 'proxy.status', proxy: proxyStatus });
    }
  });

  proxy.eventSeq = events.reduce((max, event) => Math.max(max, Number(event.id.match(/^network-\d+-(\d+)$/)?.[1]) || 0), 0);

  let failedRunRecorded = null;
  const terminal = new TerminalSession({
    codexBin,
    defaultCwd: path.resolve(String(options.workdir || process.cwd())),
    onOutput(output) {
      if (parser && (output.stream === 'stdout' || output.stream === 'stderr')) {
        parser.feed(output.data, output.stream);
      }
      broadcast({ type: 'output', output });
    },
    onStatus(status) {
      if (parser && status.state !== 'running') {
        parser.flush();
      }
      if (status.state === 'failed' && failedRunRecorded !== activeRunId) {
        failedRunRecorded = activeRunId;
        pushLocalEvent({ category: 'error', type: 'session.failed',
          summary: status.error || `Codex exited with code ${status.exitCode ?? 'unknown'}`,
          payload: { error: status.error || `Codex exited with code ${status.exitCode ?? 'unknown'}`, exit_code: status.exitCode, signal: status.signal } });
      }
      broadcast({ type: 'status', status });
    }
  });

  const sockets = new Set();

  resetTimeline(activeRunId);

  function broadcast(payload) {
    for (const socket of [...sockets]) {
      if (socket.readyState !== WebSocket.OPEN) {
        sockets.delete(socket);
        continue;
      }

      send(socket, payload);
    }
  }

  function pushEvent(event) {
    if (event.body_truncated || event.body_json_truncated) truncatedPayloads++;
    if (event.body_decode_error) decodeErrors++;
    const evicted = retainCaptureEvent(events, event, maxEvents);
    droppedEvents += evicted.length;
    if (droppedContextEvents != null) droppedContextEvents += evicted.filter(isContextEvidence).length;
    stats = accumulateCodexStats(stats, event);
    broadcast({ type: 'codex.event', event, evicted_event_ids: evicted.map((entry) => entry.id), stats, capture: captureStatus() });

    const derivedEvents = deriveModelTraceEvents(event, {
      runId: event.runId ?? activeRunId,
      nextSeq: () => {
        localEventSeq += 1;
        return localEventSeq;
      }
    });
    for (const derivedEvent of derivedEvents) {
      const removed = retainCaptureEvent(events, derivedEvent, maxEvents);
      droppedEvents += removed.length;
      if (droppedContextEvents != null) droppedContextEvents += removed.filter(isContextEvidence).length;
      stats = accumulateCodexStats(stats, derivedEvent);
      broadcast({ type: 'codex.event', event: derivedEvent, evicted_event_ids: removed.map((entry) => entry.id), stats, capture: captureStatus() });
    }
    checkpointCapture();
  }

  function pushLocalEvent(partial) {
    localEventSeq += 1;
    pushEvent({
      id: `local-${activeRunId}-${localEventSeq}`,
      runId: activeRunId,
      seq: localEventSeq,
      timestamp: isoNow(),
      stream: 'system',
      category: 'system',
      ...partial
    });
  }

  function broadcastSnapshot() {
    broadcast({
      type: 'snapshot',
      native_session: nativeSession,
      capture: captureStatus(),
      runId: activeRunId,
      status: terminal.getStatus(),
      proxy: proxyStatus,
      defaults: systemDefaults,
      stats,
      events
    });
  }

  app.use(express.json({ limit: String(options.jsonLimit || '32mb') }));
  app.use((error, _req, res, next) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: '附件请求过大，每批文件合计最多 20 MB，请分批上传。' });
    if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: '请求 JSON 无效，请重新上传。' });
    next(error);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/native-context', async (req, res) => {
    const threadId = nativeSession?.thread_id;
    const runId = nativeSession?.run_id;
    if (!threadId || req.query.thread_id !== threadId) return res.status(404).json({ available: false });
    const context = await readNativeContext(threadId);
    if (nativeSession?.thread_id !== threadId || nativeSession?.run_id !== runId) return res.status(409).json({ available: false });
    if (context) {
      const key = JSON.stringify([runId, context]);
      if (key !== nativeContextKey) {
        nativeContextKey = key;
        pushLocalEvent({ type: 'native.context', category: 'system', summary: 'Native Codex context window snapshot', payload: context });
      }
    }
    res.set('Cache-Control', 'no-store').json({ available: Boolean(context), context });
  });

  app.get('/api/proxy/connection', (_req, res) => {
    res.json({
      base_url: proxyStatus.base_url || null,
      command: proxyStatus.enabled ? injectCodexBaseUrl(shellArg(codexBin), proxyStatus.base_url) : null,
      capture: captureStatus()
    });
  });

  app.get('/api/models', async (_req, res) => {
    systemDefaults = await readCodexConfigDefaults(String(options.configPath || defaultCodexConfigPath));
    const catalog = await readLocalModels(options.modelsCachePath || path.join(defaultCodexHome, 'models_cache.json'), systemDefaults);
    res.set('Cache-Control', 'no-store').json({ ...catalog, defaults: systemDefaults });
  });

  app.get('/api/proxy/status', (_req, res) => {
    res.json({ proxy: proxyStatus });
  });

  app.get('/api/workspace/check', (req, res) => {
    const fallbackCwd = terminal.getStatus().cwd || path.resolve(String(options.workdir || process.cwd()));
    const cwd = selectWorkspaceCwd(req.query.cwd, fallbackCwd);
    res.json({
      workspace: inspectWorkspace(cwd)
    });
  });

  app.get('/api/workspace/tree', async (req, res) => {
    try {
      const fallbackCwd = terminal.getStatus().cwd || path.resolve(String(options.workdir || process.cwd()));
      const cwd = selectWorkspaceCwd(req.query.cwd, fallbackCwd);
      const workspace = inspectWorkspace(cwd);
      if (!workspace.exists || !workspace.isDirectory) {
        res.status(400).json({
          error: workspace.blocker || 'workspace directory is not available'
        });
        return;
      }

      const relative = normalizeWorkspaceRelative(req.query.relative);
      const maxEntriesRaw = Number.parseInt(String(req.query.max_entries || ''), 10);
      const maxEntries = Number.isFinite(maxEntriesRaw) && maxEntriesRaw > 0 ? Math.min(maxEntriesRaw, 1000) : 300;
      const tree = await listWorkspaceDirectory(workspace.cwd, relative, {
        maxEntries
      });
      res.json(tree);
    } catch (error) {
      res.status(400).json({
        error: error?.message || String(error || 'failed to list workspace tree')
      });
    }
  });

  app.post('/api/workspace/mirror', async (req, res) => {
    try {
      const fallbackCwd = terminal.getStatus().cwd || path.resolve(String(options.workdir || process.cwd()));
      const cwd = selectWorkspaceCwd(req.body?.cwd, fallbackCwd);
      const mirror = await mirrorWorkspace(cwd, {
        force: req.body?.force === true
      });

      res.json({
        mirror,
        workspace: mirror.workspace
      });
    } catch (error) {
      res.status(400).json({
        error: error?.message || String(error || 'failed to mirror workspace')
      });
    }
  });

  app.post('/api/attachments', async (req, res) => {
    try {
      const files = Array.isArray(req.body?.files) ? req.body.files : [];
      if (!files.length) {
        res.status(400).json({
          error: 'files are required'
        });
        return;
      }

      const attachments = await storeAttachments(files, {
        rootDir: attachmentRoot
      });

      res.json({
        attachments
      });
    } catch (error) {
      res.status(400).json({
        error: error?.message || String(error || 'failed to store attachments')
      });
    }
  });

  app.get('/api/snapshot', (_req, res) => {
    res.json({
      native_session: nativeSession,
      capture: captureStatus(),
      runId: activeRunId,
      status: terminal.getStatus(),
      proxy: proxyStatus,
      defaults: systemDefaults,
      stats,
      events
    });
  });

  app.get('/api/status', (_req, res) => {
    res.json({
      native_session: nativeSession,
      capture: captureStatus(),
      runId: activeRunId,
      status: terminal.getStatus(),
      proxy: proxyStatus,
      defaults: systemDefaults,
      stats,
      eventCount: events.length
    });
  });

  app.use('/vendor/xterm', express.static(path.resolve(projectRoot, 'node_modules', '@xterm', 'xterm')));
  app.use('/vendor/xterm-addon-fit', express.static(path.resolve(projectRoot, 'node_modules', '@xterm', 'addon-fit')));

  app.use(express.static(publicDir));

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }

    res.sendFile(path.join(publicDir, 'index.html'));
  });

  const server = http.createServer(app);

  const wss = new WebSocketServer({ server, path: '/ws/terminal' });

  wss.on('connection', (ws) => {
    sockets.add(ws);

    send(ws, {
      type: 'snapshot',
      native_session: nativeSession,
      capture: captureStatus(),
      runId: activeRunId,
      status: terminal.getStatus(),
      proxy: proxyStatus,
      defaults: systemDefaults,
      stats,
      events
    });

    ws.on('message', (raw) => {
      const parsed = safeJsonParse(String(raw));
      if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
        send(ws, { type: 'error', message: 'invalid message' });
        return;
      }

      const message = parsed.value;

      if (message.type === 'start') {
        if (terminal.getStatus().state === 'running') {
          send(ws, { type: 'error', code: 'RUN_IN_PROGRESS', message: 'A task is already running. Wait for it to finish or stop it first.' });
          return;
        }
        let attemptRunId = null;
        try {
          validateNativeTask(message);
          assertReadableAttachments(message.attachments);
          const rawCommand = buildStartCommand(message, codexBin);
          const runId = activeRunId + 1;
          resetTimeline(runId);
          attemptRunId = runId;
          const attachments = normalizeSessionAttachments(message.attachments);
          const explicitCommand = typeof message.command === 'string' ? message.command.trim() : '';
          const taskInput = typeof message.task === 'string' ? message.task.trim() : '';
          const isTaskRequest = Boolean(taskInput || (!explicitCommand && attachments.length) || (explicitCommand && isLikelyTaskText(explicitCommand)));
          const resolvedTask = isTaskRequest ? buildResolvedTaskPrompt(message) : null;
          const resolvedModel = resolveRequestedModel(message.model, systemDefaults.model);
          // With no explicit override, let Codex resolve its own live configuration.
          const command = injectCodexBaseUrl(rawCommand, proxyStatus?.base_url);
          const closeStdin = shouldCloseStdin(message, command);
          const extraEnv = buildProxyEnv(proxyStatus);
          const requestedCwd = message.cwd ? String(message.cwd) : undefined;
          nativeSession = isTaskRequest ? {
            run_id: runId,
            thread_id: message.thread_id || null,
            cwd: path.resolve(requestedCwd || terminal.getStatus().cwd),
            mode: message.thread_id ? 'native-resume' : 'native-new'
          } : null;

          pushLocalEvent({
            category: 'request',
            type: 'session.request',
            summary: isTaskRequest
              ? `Run task: ${truncateText(taskInput || explicitCommand || attachments.map((file) => file.original_name).join(', '), 140)}`
              : `Start command: ${truncateText(command, 140)}`,
            payload: {
              mode: nativeSession?.mode || 'command',
              thread_id: nativeSession?.thread_id || null,
              history_source: 'codex-native-session',
              task: isTaskRequest ? taskInput || explicitCommand || '' : null,
              resolved_task: resolvedTask,
              command,
              raw_command: rawCommand,
              cwd: requestedCwd || terminal.getStatus().cwd || null,
              requested_model: typeof message.model === 'string' ? message.model : null,
              model: resolvedModel || null,
              attachments,
              close_stdin: closeStdin,
              injected_base_urls: proxyStatus?.base_url
                ? {
                    openai_base_url: proxyStatus.base_url,
                    chatgpt_base_url: proxyStatus.base_url
                  }
                : null
            }
          });

          const status = terminal.start({
            command,
            cwd: requestedCwd,
            closeStdin,
            extraEnv
          });

          pushLocalEvent({
            type: 'session.started',
            summary: status?.pid ? `Process started (pid ${status.pid})` : 'Process started',
            payload: {
              command: status?.command || command,
              cwd: status?.cwd || requestedCwd || null,
              pid: status?.pid || null,
              transport: status?.transport || null,
              shell: status?.shell || null,
              platform: status?.platform || null,
              started_at: status?.startedAt || null
            }
          });

          send(ws, {
            type: 'started',
            native_session: nativeSession,
            capture: captureStatus(),
            runId: activeRunId,
            command,
            closeStdin,
            proxy: proxyStatus,
            defaults: systemDefaults,
            status,
            stats,
            events
          });
          broadcastSnapshot();
        } catch (error) {
          pushLocalEvent({
            // Validation can reject a submission before a run exists. Never
            // attribute that rejection to the previous successful conversation.
            runId: attemptRunId,
            category: 'error',
            type: 'session.start_failed',
            summary: String(error?.message || error || 'failed to start session'),
            payload: {
              message: String(error?.message || error || 'failed to start session')
            }
          });
          send(ws, { type: 'error', message: error.message });
        }
        return;
      }

      if (message.type === 'input') {
        const data = typeof message.data === 'string' ? message.data : '';
        const ok = terminal.write(data);
        if (!ok) {
          send(ws, { type: 'error', message: 'terminal not running' });
        }
        return;
      }

      if (message.type === 'resize') {
        terminal.resize(message.cols, message.rows);
        return;
      }

      if (message.type === 'stop') {
        const stopped = terminal.stop();
        pushLocalEvent({
          type: 'session.stopped',
          summary: stopped ? 'Session stopped by user' : 'Stop requested with no running session',
          payload: {
            stopped
          }
        });
        send(ws, {
          type: 'stopped',
          stopped,
          runId: activeRunId,
          status: terminal.getStatus(),
          stats
        });
        return;
      }

      if (message.type === 'ping') {
        send(ws, { type: 'pong', at: Date.now() });
        return;
      }

      send(ws, { type: 'error', message: `unknown message type: ${message.type}` });
    });

    ws.on('close', () => {
      sockets.delete(ws);
    });
  });

  await new Promise((resolve, reject) => {
    function handleError(error) {
      reject(error);
    }

    server.once('error', handleError);
    server.listen(port, host, () => {
      server.off('error', handleError);
      resolve();
    });
  });

  if (options.proxy !== false) {
    try {
      proxyStatus = {
        ...proxyStatus,
        ...(await proxy.start())
      };
    } catch (error) {
      const firstMessage = error?.message || String(error || 'failed to start proxy');
      if (firstMessage.includes('EADDRINUSE')) {
        try {
          proxy.port = 0;
          proxyStatus = {
            ...proxyStatus,
            ...(await proxy.start())
          };
          proxyStatus = {
            ...proxyStatus,
            warning: `Configured proxy port is occupied, auto-switched to ${proxyStatus.port}`
          };
        } catch (retryError) {
          proxyStatus = {
            enabled: false,
            error: retryError?.message || String(retryError || firstMessage)
          };
        }
      } else {
        proxyStatus = {
          enabled: false,
          error: firstMessage
        };
      }
    }
  }

  broadcast({ type: 'proxy.status', proxy: proxyStatus });

  return {
    server,
    stopRunner() {
      return terminal.stop();
    },
    closeSockets() {
      for (const socket of sockets) {
        try {
          socket.close();
        } catch {
          // ignore
        }
      }
      sockets.clear();
    },
    async stopProxy() {
      await proxy.stop();
    },
    async flushCapture() {
      checkpointCapture();
      return await captureStore?.flush();
    },
  };
}
