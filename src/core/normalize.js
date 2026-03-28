import path from 'node:path';
import { isObject, normalizeKey, safeStringify, toIsoMaybe, walkObject } from './utils.js';

const TIMESTAMP_KEYS = new Set([
  'timestamp',
  'time',
  'created_at',
  'updated_at',
  'started_at',
  'finished_at',
  'ts'
]);

const MODEL_KEYS = new Set(['model', 'model_name', 'model_id']);
const ROLE_KEYS = new Set(['role', 'sender', 'actor']);
const EVENT_TYPE_KEYS = new Set(['type', 'event', 'event_type', 'kind']);

const INPUT_TOKEN_KEYS = new Set(['input_tokens', 'prompt_tokens', 'tokens_in', 'input_token_count']);
const OUTPUT_TOKEN_KEYS = new Set([
  'output_tokens',
  'completion_tokens',
  'tokens_out',
  'output_token_count'
]);
const TOTAL_TOKEN_KEYS = new Set(['total_tokens', 'token_count', 'tokens_total']);
const CONTEXT_TOKEN_KEYS = new Set(['context_tokens', 'cached_tokens']);

const REQUEST_HINTS = ['request', 'input', 'prompt', 'user_message'];
const RESPONSE_HINTS = ['response', 'output', 'completion', 'assistant_message'];

function flattenKeyValues(root) {
  const result = [];
  walkObject(root, (value, pointer) => {
    if (!pointer.length) {
      return;
    }
    const key = pointer[pointer.length - 1];
    if (typeof key !== 'string') {
      return;
    }
    result.push({ key: normalizeKey(key), value, pointer });
  });
  return result;
}

function isNumeric(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function firstStringByKey(keyValues, keys) {
  for (const item of keyValues) {
    if (!keys.has(item.key)) {
      continue;
    }
    if (typeof item.value === 'string' && item.value.trim()) {
      return item.value.trim();
    }
  }
  return null;
}

function firstDateByKey(keyValues, keys) {
  for (const item of keyValues) {
    if (!keys.has(item.key)) {
      continue;
    }
    const iso = toIsoMaybe(item.value);
    if (iso) {
      return iso;
    }
  }
  return null;
}

function includesAny(text, values) {
  const normalized = String(text || '').toLowerCase();
  return values.some((value) => normalized.includes(value));
}

function detectRequestSignal({ eventType, role, allText }) {
  if (role === 'user' || role === 'system' || role === 'developer') {
    return true;
  }
  if (eventType && includesAny(eventType, REQUEST_HINTS)) {
    return true;
  }
  return includesAny(allText, ['"role":"user"', '"direction":"request"']);
}

function detectResponseSignal({ eventType, role, allText }) {
  if (role === 'assistant' || role === 'model') {
    return true;
  }
  if (eventType && includesAny(eventType, RESPONSE_HINTS)) {
    return true;
  }
  return includesAny(allText, ['"role":"assistant"', '"direction":"response"']);
}

function extractTokens(root) {
  const totals = {
    input: 0,
    output: 0,
    total: 0,
    context: 0
  };

  walkObject(root, (value) => {
    if (!isObject(value)) {
      return;
    }

    for (const [rawKey, rawValue] of Object.entries(value)) {
      if (!isNumeric(rawValue)) {
        continue;
      }

      const key = normalizeKey(rawKey);
      if (INPUT_TOKEN_KEYS.has(key)) {
        totals.input += rawValue;
      } else if (OUTPUT_TOKEN_KEYS.has(key)) {
        totals.output += rawValue;
      } else if (TOTAL_TOKEN_KEYS.has(key)) {
        totals.total += rawValue;
      } else if (CONTEXT_TOKEN_KEYS.has(key)) {
        totals.context += rawValue;
      }
    }
  });

  if (!totals.total) {
    totals.total = totals.input + totals.output;
  }

  return totals;
}

function extractToolName(keyValues, allText) {
  const candidateKeys = ['recipient_name', 'tool_name', 'function_name', 'tool', 'function'];

  for (const key of candidateKeys) {
    for (const item of keyValues) {
      if (item.key !== key) {
        continue;
      }
      if (typeof item.value === 'string' && item.value.trim()) {
        return item.value.trim();
      }
      if (isObject(item.value) && typeof item.value.name === 'string') {
        return item.value.name.trim();
      }
    }
  }

  const match = allText.match(/"recipient_name"\s*:\s*"([^"]+)"/i);
  return match?.[1] || null;
}

function extractSkillName(keyValues, allText) {
  for (const item of keyValues) {
    if (item.key.includes('skill') && typeof item.value === 'string' && item.value.trim()) {
      return item.value.trim();
    }

    if (
      typeof item.value === 'string' &&
      item.value.toLowerCase().includes('/skills/') &&
      item.value.toLowerCase().endsWith('skill.md')
    ) {
      const base = path.basename(path.dirname(item.value));
      return base || item.value;
    }
  }

  const skillRef = allText.match(/\/skills\/([^\/"]+)\//i);
  return skillRef?.[1] || null;
}

function extractAgentMdReference(keyValues, allText) {
  for (const item of keyValues) {
    if (typeof item.value !== 'string') {
      continue;
    }
    if (item.value.toLowerCase().includes('agent.md')) {
      return item.value;
    }
  }

  const inlineMatch = allText.match(/[^"\s]*agent\.md/gi);
  return inlineMatch?.[0] || null;
}

function detectImageSignal(keyValues, root) {
  let hasSignal = false;

  for (const item of keyValues) {
    if (item.key.includes('image')) {
      hasSignal = true;
      break;
    }

    if (item.key === 'type' && (item.value === 'image' || item.value === 'local_image')) {
      hasSignal = true;
      break;
    }
  }

  if (hasSignal) {
    return true;
  }

  if (Array.isArray(root?.content)) {
    return root.content.some((part) => part?.type === 'image' || part?.type === 'local_image');
  }

  return false;
}

function estimateContext(root) {
  let messageCount = 0;
  let promptChars = 0;

  if (Array.isArray(root?.messages)) {
    messageCount += root.messages.length;
    for (const item of root.messages) {
      if (typeof item?.content === 'string') {
        promptChars += item.content.length;
      }
    }
  }

  if (Array.isArray(root?.input)) {
    for (const item of root.input) {
      if (Array.isArray(item?.content)) {
        for (const part of item.content) {
          if (typeof part?.text === 'string') {
            promptChars += part.text.length;
          }
        }
      }
    }
  }

  return { messageCount, promptChars };
}

function makeTitle({ category, toolName, skillName, agentMdRef, model, eventType }) {
  if (category === 'parse_error') {
    return 'Parse error';
  }
  if (category === 'tool_call') {
    return `Tool call: ${toolName || 'unknown'}`;
  }
  if (category === 'skill_call') {
    return `Skill call: ${skillName || 'unknown'}`;
  }
  if (category === 'agent_md') {
    return `Agent file reference: ${agentMdRef || 'agent.md'}`;
  }
  if (category === 'multimodal_image') {
    return 'Image multimodal event';
  }
  if (category === 'request') {
    return `Model request${model ? ` (${model})` : ''}`;
  }
  if (category === 'response') {
    return `Model response${model ? ` (${model})` : ''}`;
  }
  return eventType || 'Generic event';
}

export function normalizeRecord(record, index) {
  if (record.__parseError) {
    return {
      id: index,
      category: 'parse_error',
      tags: ['parse_error'],
      direction: 'unknown',
      timestamp: null,
      model: null,
      eventType: 'parse_error',
      toolName: null,
      skillName: null,
      agentMdRef: null,
      tokens: { input: 0, output: 0, total: 0, context: 0 },
      context: { messageCount: 0, promptChars: 0 },
      title: 'Parse error',
      source: record.__source || null,
      raw: {
        error: record.__parseError,
        rawLine: record.__rawLine
      }
    };
  }

  const root = record.payload;
  const keyValues = flattenKeyValues(root);
  const allText = safeStringify(root);

  const timestamp = firstDateByKey(keyValues, TIMESTAMP_KEYS);
  const model = firstStringByKey(keyValues, MODEL_KEYS);
  const role = firstStringByKey(keyValues, ROLE_KEYS)?.toLowerCase() || null;
  const eventType = firstStringByKey(keyValues, EVENT_TYPE_KEYS)?.toLowerCase() || null;

  const tokens = extractTokens(root);
  const context = estimateContext(root);
  const toolName = extractToolName(keyValues, allText);
  const skillName = extractSkillName(keyValues, allText);
  const agentMdRef = extractAgentMdReference(keyValues, allText);

  const hasTool = Boolean(toolName) || includesAny(allText, ['tool_call', 'recipient_name', 'functions.']);
  const hasSkill = Boolean(skillName) || includesAny(allText, ['skill.md', '"skill"', '/skills/']);
  const hasAgentMd = Boolean(agentMdRef);
  const hasImage = detectImageSignal(keyValues, root);
  const isRequest = detectRequestSignal({ eventType, role, allText });
  const isResponse = detectResponseSignal({ eventType, role, allText });

  const tags = [];
  if (hasTool) tags.push('tool_call');
  if (hasSkill) tags.push('skill_call');
  if (hasAgentMd) tags.push('agent_md');
  if (hasImage) tags.push('multimodal_image');
  if (isRequest) tags.push('request');
  if (isResponse) tags.push('response');

  const category =
    tags.find((item) => ['tool_call', 'skill_call', 'agent_md', 'multimodal_image', 'request', 'response'].includes(item)) ||
    'info';

  let direction = 'unknown';
  if (role === 'user' || role === 'developer' || role === 'system' || isRequest) {
    direction = 'inbound';
  } else if (role === 'assistant' || role === 'model' || isResponse) {
    direction = 'outbound';
  }

  return {
    id: index,
    category,
    tags,
    direction,
    timestamp,
    model,
    eventType,
    toolName,
    skillName,
    agentMdRef,
    tokens,
    context,
    title: makeTitle({ category, toolName, skillName, agentMdRef, model, eventType }),
    source: record.__source || null,
    raw: root
  };
}
