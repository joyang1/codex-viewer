/**
 * Server-Sent Events parsing utilities
 */

import { safeJsonParse } from './utils.js';

/**
 * Parse SSE chunk buffer into events
 * @param {string} buffer
 * @returns {{ events: string[], remaining: string }}
 */
export function parseSseChunkBuffer(buffer) {
  const events = [];
  const text = String(buffer || '').replace(/^\uFEFF/, '');
  // Treat CRLF as one newline, even when an event is split between chunks.
  const boundary = /(?:\r\n|\n|\r(?!\n))(?:\r\n|\n|\r(?!\n))/g;
  let start = 0;
  for (const match of text.matchAll(boundary)) {
    const lines = text.slice(start, match.index).split(/\r\n|\r|\n/);
    start = match.index + match[0].length;
    const data = lines
      .filter((line) => line === 'data' || line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''));
    if (data.length) events.push(data.join('\n'));
  }
  const remaining = text.slice(start);
  return { events, remaining };
}

/**
 * Build responses create body from WebSocket frame
 * @param {string} frameText
 * @returns {Object|null}
 */
export function buildResponsesCreateBody(frameText) {
  const parsed = safeJsonParse(frameText);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
    return null;
  }

  if (parsed.value.type !== 'response.create') {
    return null;
  }

  const body = { ...parsed.value };
  delete body.type;
  if (body.stream !== true) {
    body.stream = true;
  }
  return body;
}
