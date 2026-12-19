import { buildContextChain, requestScope } from './context-chain.js';
import { splitContextLayers } from './context-inspector.js';
import { isSetup } from './context-selection.js';

export const CONTEXT_CATEGORIES = ['system', 'tools', 'conversation', 'mcp', 'skills'];

// Emit the same disjoint spans to the optional tokenizer as to the character meter.
export function measureContextComposition(body, input, onText) {
  const counts = Object.fromEntries(CONTEXT_CATEGORIES.map(key => [key, 0]));
  const excluded = { media: 0, opaque: 0, other: 0 };
  function record(key, text) {
    counts[key] += text.length;
    if (text) onText?.(key, text);
  }
  function addText(text, category, detectSkills = false) {
    if (typeof text !== 'string') return;
    if (/^data:(?:image|audio|video|application)\//i.test(text)) { excluded.media++; return; }
    const spans = detectSkills ? splitContextLayers({ instructions: text }, [], 'input').skills
      .map(({ start, end }) => [start, end]).sort((a, b) => a[0] - b[0]) : [];
    let end = 0;
    for (const [start, stop] of spans) {
      if (start > end) record(category, text.slice(end, start));
      if (stop > end) record('skills', text.slice(Math.max(start, end), stop));
      end = Math.max(end, stop);
    }
    record(category, text.slice(end));
  }
  function content(value, category, detectSkills = false) {
    if (typeof value === 'string') { addText(value, category, detectSkills); return; }
    if (Array.isArray(value)) { value.forEach(item => content(item, category, detectSkills)); return; }
    if (!value || typeof value !== 'object') return;
    const type = value.type || '';
    if (/image|audio|video|file/.test(type) && !/text|transcript/.test(type)) { excluded.media++; return; }
    if (value.encrypted_content || /compaction/.test(type)) excluded.opaque++;
    const keys = ['text', 'content', 'input', 'output', 'arguments', 'summary', 'transcript'].filter(key => value[key] != null);
    if (!keys.length && !value.encrypted_content && !/compaction/.test(type)) excluded.other++;
    for (const key of keys) {
      if (key === 'arguments' && typeof value[key] === 'object') addText(JSON.stringify(value[key]), category);
      else content(value[key], category, detectSkills);
    }
  }
  function tools(definitions, namespace = '') {
    if (!Array.isArray(definitions)) return;
    for (const tool of definitions) {
      const name = [namespace, tool?.namespace, tool?.name || tool?.function?.name || ''].filter(Boolean).join('.');
      const mcp = tool?.type === 'mcp' || Boolean(tool?.server_label) || /(?:^|\.)mcp(?:__|[._]|$)/i.test(name);
      const category = mcp ? 'mcp' : 'tools';
      if (tool?.type === 'namespace' && Array.isArray(tool.tools)) {
        const { tools: children, ...declaration } = tool;
        record(category, JSON.stringify(declaration));
        tools(children, name);
      } else record(category, JSON.stringify(tool) || '');
    }
  }
  content(body.instructions, 'system', true);
  tools(body.tools);
  for (const item of input) {
    if (item?.type === 'additional_tools' || item?.type === 'mcp_list_tools') {
      tools(item.tools, item.type === 'mcp_list_tools' ? `mcp__${item.server_label || 'server'}` : '');
    } else {
      const system = ['system', 'developer'].includes(item?.role);
      content(item, system ? 'system' : 'conversation', system || item?.role === 'user');
    }
  }
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return { total, excluded, categories: CONTEXT_CATEGORIES.map(key => ({ key, characters: counts[key], percent: total ? counts[key] / total * 100 : 0 })) };
}

export function latestInputRequest(events, { threadId, runId } = {}) {
  const inScope = requestScope(events, threadId, runId);
  return events.findLast(event => event.type === 'model.request' &&
    event.payload?.request_body && !isSetup(event) && inScope(event));
}

export function contextComposition(events, { threadId, runId, onText } = {}) {
  const request = latestInputRequest(events, { threadId, runId });
  if (!request) return null;
  const chain = buildContextChain(events, request.id);
  if (!chain) return null;
  const sources = new Map(events.map(event => [event.id, event]));
  const evidence = chain.ancestry.flatMap(record => [record.event.payload?.source_event_id,
    ...(record === chain.current ? [] : [record.response?.payload?.source_event_id,
      ...record.outputSources.map(item => item.sourceEventId || sources.get(item.eventId)?.payload?.source_event_id)])]);
  const incomplete = chain.issues.length > 0 || evidence.some(id => !sources.has(id));
  return { ...measureContextComposition(chain.current.body, chain.linked.map(item => item.value), onText),
    requestId: request.id, model: chain.current.body.model, incomplete };
}
