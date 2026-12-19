/**
 * Message body extraction utilities
 */

import { safeJsonStringify, toNumber } from './utils.js';

/**
 * Collect text content from nested message structures
 * @param {unknown} value
 * @param {string[]} out
 * @param {number} depth
 */
export function collectContentText(value, out, depth = 0) {
  if (depth > 4 || out.length >= 200 || value == null) {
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
      collectContentText(item, out, depth + 1);
      if (out.length >= 200) {
        break;
      }
    }
    return;
  }

  if (typeof value === 'object') {
    const blockType = String(value.type || '').trim().toLowerCase();
    if (blockType.includes('image')) {
      const label =
        value.file_id ||
        value.filename ||
        value.name ||
        value.url ||
        value.image_url?.url ||
        value.image_url;
      out.push(label ? `[image] ${String(label).trim()}` : '[image]');
      return;
    }

    if (blockType.includes('file')) {
      const label = value.filename || value.name || value.file_id || value.url;
      out.push(label ? `[file] ${String(label).trim()}` : '[file]');
      return;
    }

    if (blockType.includes('audio')) {
      out.push('[audio]');
      return;
    }

    for (const key of ['text', 'input_text', 'output_text', 'content', 'message', 'value', 'output', 'result', 'results', 'response', 'stdout', 'stderr', 'query', 'search_query', 'title', 'url']) {
      if (key in value) {
        collectContentText(value[key], out, depth + 1);
        if (out.length >= 200) {
          return;
        }
      }
    }
  }
}

/**
 * Normalize a single message entry
 * @param {unknown} entry
 * @param {number} index
 * @returns {{ index: number, role: string, text: string }}
 */
export function normalizeMessage(entry, index) {
  if (entry == null) {
    return { index, role: 'unknown', text: '' };
  }

  if (typeof entry === 'string') {
    return {
      index,
      role: 'unknown',
      text: String(entry)
    };
  }

  if (typeof entry !== 'object') {
    return {
      index,
      role: 'unknown',
      text: String(entry)
    };
  }

  const role = String(entry.role || entry.author || entry.type || 'unknown');
  const fragments = [];
  collectContentText(entry.content ?? entry.input ?? entry.message ?? entry.text ?? entry, fragments);
  const text = fragments.length > 0 ? fragments.join('\n') : safeJsonStringify(entry, '');

  return {
    index,
    role,
    text
  };
}

/**
 * Find message array in JSON body
 * @param {unknown} bodyJson
 * @returns {{ path: string, value: unknown[] }|null}
 */
export function findMessageArray(bodyJson) {
  if (!bodyJson || typeof bodyJson !== 'object') {
    return null;
  }

  const candidates = [
    ['messages', bodyJson.messages],
    ['input', bodyJson.input],
    ['request.messages', bodyJson.request?.messages],
    ['request.input', bodyJson.request?.input],
    ['body.messages', bodyJson.body?.messages],
    ['body.input', bodyJson.body?.input]
  ];

  for (const [path, value] of candidates) {
    if (Array.isArray(value) && value.length > 0) {
      return { path, value };
    }
  }

  return null;
}

/**
 * Create synthetic message from role and value
 * @param {string} role
 * @param {unknown} value
 * @param {number} index
 * @returns {{ index: number, role: string, text: string }}
 */
export function createSyntheticMessage(role, value, index = 0) {
  const normalized = normalizeMessage(
    typeof value === 'object' && value !== null ? { ...value, role: value.role || role } : { role, text: value },
    index
  );
  return {
    ...normalized,
    role
  };
}

/**
 * Find synthetic instruction entries in body
 * @param {unknown} bodyJson
 * @returns {Array<{ path: string, role: string, value: unknown }>}
 */
export function findSyntheticInstructionEntries(bodyJson) {
  if (!bodyJson || typeof bodyJson !== 'object') {
    return [];
  }

  const entries = [];
  const candidates = [
    ['instructions', 'instructions', bodyJson.instructions],
    ['request.instructions', 'instructions', bodyJson.request?.instructions],
    ['body.instructions', 'instructions', bodyJson.body?.instructions]
  ];

  for (const [path, role, value] of candidates) {
    if (value == null || (Array.isArray(value) && value.length === 0)) {
      continue;
    }
    if (Array.isArray(value)) {
      continue;
    }
    if (typeof value === 'string' && !value.trim()) {
      continue;
    }
    entries.push({ path, role, value });
  }

  return entries;
}

/**
 * Find synthetic input entries in body
 * @param {unknown} bodyJson
 * @returns {Array<{ path: string, role: string, value: unknown }>}
 */
export function findSyntheticInputEntries(bodyJson) {
  if (!bodyJson || typeof bodyJson !== 'object') {
    return [];
  }

  const entries = [];
  const candidates = [
    ['input', 'user', bodyJson.input],
    ['request.input', 'user', bodyJson.request?.input],
    ['body.input', 'user', bodyJson.body?.input]
  ];

  for (const [path, role, value] of candidates) {
    if (value == null || (Array.isArray(value) && value.length === 0)) {
      continue;
    }
    if (Array.isArray(value)) {
      continue;
    }
    if (typeof value === 'string' && !value.trim()) {
      continue;
    }
    entries.push({ path, role, value });
  }

  return entries;
}

/**
 * Extract message body from JSON
 * @param {unknown} bodyJson
 * @returns {Object|null}
 */
export function extractMessageBody(bodyJson) {
  const found = findMessageArray(bodyJson);
  const instructionEntries = findSyntheticInstructionEntries(bodyJson);
  const inputFallbackEntries = found ? [] : findSyntheticInputEntries(bodyJson);
  const messages = [];
  const sourcePaths = [];

  for (const entry of instructionEntries) {
    sourcePaths.push(entry.path);
    messages.push(createSyntheticMessage(entry.role, entry.value, messages.length));
  }

  if (found) {
    sourcePaths.push(found.path);
    for (const entry of found.value.slice(0, 30 - messages.length)) {
      messages.push(normalizeMessage(entry, messages.length));
    }
  } else {
    for (const entry of inputFallbackEntries.slice(0, 30 - messages.length)) {
      sourcePaths.push(entry.path);
      messages.push(createSyntheticMessage(entry.role, entry.value, messages.length));
    }
  }

  if (!messages.length) {
    return null;
  }

  return {
    source_path: sourcePaths.join(', '),
    model: bodyJson.model || bodyJson.request?.model || null,
    stream: typeof bodyJson.stream === 'boolean' ? bodyJson.stream : null,
    message_count: messages.length,
    raw_message_count: found ? found.value.length : inputFallbackEntries.length + instructionEntries.length,
    truncated: found ? found.value.length + instructionEntries.length > messages.length : inputFallbackEntries.length + instructionEntries.length > messages.length,
    messages
  };
}

/**
 * Extract usage information from JSON
 * @param {unknown} bodyJson
 * @returns {Object|null}
 */
export function extractUsage(bodyJson) {
  if (!bodyJson || typeof bodyJson !== 'object') {
    return null;
  }

  const usage = bodyJson.usage || bodyJson.response?.usage || bodyJson.result?.usage;
  if (!usage || typeof usage !== 'object') {
    return null;
  }

  return {
    input_tokens: toNumber(usage.input_tokens || usage.prompt_tokens),
    cached_input_tokens: toNumber(
      usage.cached_input_tokens || usage.cache_read_input_tokens || usage.input_tokens_details?.cached_tokens || usage.prompt_tokens_details?.cached_tokens
    ),
    output_tokens: toNumber(usage.output_tokens || usage.completion_tokens),
    total_tokens: toNumber(usage.total_tokens)
  };
}
