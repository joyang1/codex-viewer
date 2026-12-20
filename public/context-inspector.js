import { buildContextChain, matchesRequest, nativeRunThreads, sameContextSession, requestSessionId } from './context-chain.js';
import { requestContextFor, runTraceEvents } from './conversation-trace.js';
import { assistantMessageText, capturedAssistantText, cliAnswer } from './conversation-output.js';
import { inspectHarnessEvidence } from './harness-evidence.js';
import { describeRequestSequence, isSetup } from './context-selection.js';
import { measureContextRecord } from './context-metrics.js';
const encode = (value) => JSON.stringify(value);

export function splitContextLayers(body, input, inputKey) {
  const systemPrompt = [];
  const sources = [];
  function collect(value, source) {
    if (typeof value === 'string') sources.push({ source, text: value });
    else if (Array.isArray(value)) value.forEach((item, index) => collect(item, `${source}[${index}]`));
    else if (value && typeof value === 'object') {
      for (const key of ['text', 'content']) if (Object.hasOwn(value, key)) collect(value[key], `${source}.${key}`);
    }
  }
  if (body.instructions != null) {
    systemPrompt.push({ source: 'instructions', role: 'instructions', value: body.instructions });
    collect(body.instructions, 'instructions');
  }
  input.forEach((item, index) => {
    const source = `${inputKey}[${index}]`;
    if (['system', 'developer'].includes(item?.role) && item?.type !== 'additional_tools') systemPrompt.push({ source, role: item.role, value: item });
    collect(item, source);
  });
  const skills = [];
  for (const { source, text } of sources) {
    const spans = [];
    const tags = /<(skills_instructions|skill_instructions|available_skills|skill)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi;
    for (const match of text.matchAll(tags)) {
      spans.push({ start: match.index, end: match.index + match[0].length, detection: 'explicit-tag' });
    }
    const headings = /(?:^|\n)(#{1,6})[ \t]+(?:Skills|Available skills)[ \t]*\r?\n/gi;
    for (const match of text.matchAll(headings)) {
      const start = match.index + (match[0].startsWith('\n') ? 1 : 0);
      if (spans.some(span => start >= span.start && start < span.end)) continue;
      const tail = text.slice(match.index + match[0].length);
      const next = new RegExp(`\\n#{1,${match[1].length}}[ \\t]+`).exec(tail);
      const end = next ? match.index + match[0].length + next.index : text.length;
      spans.push({ start, end, detection: 'markdown-heading' });
    }
    // A Skills heading may wrap an explicit tag, or the tag may wrap the heading.
    // Index each range once, without changing the underlying message or its offsets.
    let covered = 0;
    for (const span of spans.sort((a, b) => a.start - b.start || b.end - a.end)) {
      if (span.end <= covered) continue;
      skills.push({ source, ...span, text: text.slice(span.start, span.end) });
      covered = span.end;
    }
  }
  const toolIO = input.flatMap((item, index) => item?.role === 'tool' || /(?:call|tool).*(?:output|result)|^(?:function_call|tool_call|custom_tool_call)$/.test(item?.type || '')
    ? [{ source: `${inputKey}[${index}]`, value: item }] : []);
  return { systemPrompt, skills, toolIO };
}

export function collectToolDefinitions(body, input, inputKey) {
  const definitions = [];
  function visit(tools, source, namespace = '') {
    if (!Array.isArray(tools)) return;
    tools.forEach((value, index) => {
      const location = `${source}[${index}]`;
      const name = value?.name || value?.function?.name || value?.type || `tool ${index + 1}`;
      const qualifiedName = namespace ? `${namespace}.${name}` : name;
      definitions.push({ source: location, name: qualifiedName, namespace, value, isNamespace: value?.type === 'namespace' });
      if (value?.type === 'namespace') visit(value.tools, `${location}.tools`, qualifiedName);
    });
  }
  visit(body.tools, 'tools');
  input.forEach((item, index) => {
    if (item?.type === 'additional_tools') visit(item.tools, `${inputKey}[${index}].tools`);
  });
  return definitions;
}

export function inspectRequestContext(events, selectedId, { scope = 'sent' } = {}) {
  const selectedIndex = events.findIndex((event) => event.id === selectedId);
  const selected = events[selectedIndex];
  const allRequests = events.flatMap((event, index) => event.type === 'model.request' ? [{ event, index }] : []);
  const sources = new Map(events.map((event) => [event.id, event]));
  // Raw request frames precede their derived model.request. Match their source
  // directly; for responses, use the connection, not the nearest global request.
  const direct = allRequests.find(({ event }) => event === selected || (selectedId && event.payload?.source_event_id === selectedId &&
    (!selected || ((selected.runId == null || selected.runId === event.runId) && matchesRequest(event, selected)))));
  if (!direct && (selected?.direction === 'client_to_server' || selected?.type === 'network.request') && (selected.body_truncated || selected.body_json_truncated || selected.body_decode_error)) return null;
  const anchor = direct?.event || (selected ? requestContextFor(events, selected, sources).modelRequest : allRequests.at(-1)?.event);
  if (anchor?.type !== 'model.request') return null;
  const threads = nativeRunThreads(events);
  const requests = allRequests.filter((entry) => sameContextSession(entry.event, anchor, threads));
  const request = requests.find((entry) => entry.event.id === anchor.id);
  if (!request) return null;
  const position = requests.indexOf(request);
  const previous = requests[position - 1]?.event;
  const body = request.event.payload?.request_body;
  if (!body || typeof body !== 'object') return null;
  const prior = previous?.payload?.request_body;
  const inputKey = Object.hasOwn(body, 'input') ? 'input' : 'messages';
  const sentInput = Array.isArray(body[inputKey]) ? body[inputKey] : body[inputKey] == null ? [] : [body[inputKey]];
  const chain = buildContextChain(events, request.event.id, threads);
  const { output, response, replyFragments } = chain.current;
  const snapshots = response?.payload?.response?.output;
  const messages = [...output, ...(Array.isArray(snapshots) ? snapshots : [])].filter(item => assistantMessageText(item));
  const final = messages.findLast(item => item.phase === 'final_answer');
  const replies = items => Array.isArray(items)
    ? items.filter(item => item?.phase !== 'commentary').map(assistantMessageText).filter(Boolean).join('\n\n') : '';
  const responseText = assistantMessageText(final) || replies(output) || replies(snapshots) ||
    (!messages.length && response && replyFragments ? capturedAssistantText(replyFragments, request.event.runId) : '');
  const run = runTraceEvents(events, request.event);
  const last = run.findLast(e => e.type === 'model.request' && !isSetup(e));
  const runAnswer = !responseText && last === request.event && request.event.runId > 0 &&
    run.filter(e => e.type === 'session.request').length <= 1
    ? cliAnswer(run.slice(run.indexOf(last) + 1), request.event.runId) : '';
  const conversationRecords = chain.records.filter((record) => record.index <= chain.current.index);
  const input = scope === 'linked' ? chain.linked.map((entry) => entry.value) : sentInput;
  const priorInput = prior?.[inputKey];
  const before = Array.isArray(priorInput) ? priorInput : priorInput == null ? [] : [priorInput];
  let commonPrefix = 0;
  if (prior) {
    while (commonPrefix < Math.min(before.length, sentInput.length) && encode(before[commonPrefix]) === encode(sentInput[commonPrefix])) commonPrefix += 1;
  }
  const keys = new Set([...Object.keys(prior || {}), ...Object.keys(body)]);
  const changes = prior ? [...keys].filter((key) => encode(prior[key]) !== encode(body[key])).map((key) => ({
    key, kind: !Object.hasOwn(prior, key) ? 'added' : !Object.hasOwn(body, key) ? 'removed' : 'changed',
    before: prior[key], after: body[key]
  })) : [];
  const source = events.find((event) => event.id === request.event.payload?.source_event_id);
  const evidenceIds = chain.ancestry.flatMap(record => [record.event.payload?.source_event_id,
    ...(record === chain.current ? [] : [record.response?.payload?.source_event_id, ...record.outputSources.map(entry => entry.sourceEventId || sources.get(entry.eventId)?.payload?.source_event_id)])]);
  const missingEvidenceIds = [...new Set(evidenceIds.filter(id => !id || !sources.has(id)).map(id => id || 'unknown-source'))];
  const legacyReplay = events.some((event) => event.runId === request.event.runId && event.type === 'session.request' && event.payload?.conversation && event.payload?.resolved_task?.startsWith('Continue this Codex conversation.'));
  const referencedResponse = body.previous_response_id ? chain.ancestry.at(-2)?.response || null : null;
  const origins = scope === 'linked' ? chain.linked : sentInput.map((value, index) => ({ value, source: `${inputKey}[${index}]`, requestId: request.event.id, origin: 'sent' }));
  const layers = splitContextLayers(body, input, inputKey);
  const definitions = collectToolDefinitions(body, input, inputKey);
  const itemSizes = new Map();
  // Top-level declarations belong to this request, not to the response-ID history.
  // Historical declarations remain in the audit export, never counted as active.
  const locate = (entry) => {
    const match = /^(?:input|messages)\[(\d+)\]/.exec(entry.source);
    const origin = match && origins[Number(match[1])];
    return origin ? { ...entry, source: entry.source.replace(match[0], origin.source), requestId: origin.requestId, origin: origin.origin } : entry;
  };
  return {
    nativeThreadId: requestSessionId(request.event),
    reply: responseText || runAnswer,
    replySource: responseText ? 'model' : runAnswer ? 'cli' : null,
    sequence: describeRequestSequence(requests.map(({ event }) => event), request.event.id),
    requestMetrics: new Map(chain.records.map(record => [record.event.id, measureContextRecord(record, itemSizes)])),
    nativeTurnIds: [...new Set(requests.map(({ event }) => event.payload?.request_body?.client_metadata?.turn_id).filter(Boolean))],
    scope, chain, conversationRecords, sentInput, origins, legacyReplay,
    harness: inspectHarnessEvidence(events, request.event.runId),
    ...Object.fromEntries(Object.entries(layers).map(([key, values]) => [key, values.map(locate)])),
    toolDefinitions: definitions.map(locate),
    event: request.event, requests: requests.map(({ event }) => event), position,
    previous, body, input, inputKey, commonPrefix, changes, referencedResponse,
    truncated: Boolean(source?.body_truncated || source?.body_json_truncated),
    sourceAvailable: Boolean(source),
    missingEvidenceIds,
    tools: Array.isArray(body.tools) ? body.tools : [],
    parameters: Object.fromEntries(Object.entries(body).filter(([key]) => !['instructions', 'input', 'messages', 'tools'].includes(key)))
  };
}
