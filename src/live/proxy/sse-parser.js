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
  let remaining = String(buffer || '');

  while (true) {
    const boundaryIndex = remaining.indexOf('\n\n');
    if (boundaryIndex === -1) {
      break;
    }

    const rawEvent = remaining.slice(0, boundaryIndex);
    remaining = remaining.slice(boundaryIndex + 2);

    const dataLines = rawEvent
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());

    if (dataLines.length > 0) {
      events.push(dataLines.join('\n'));
    }
  }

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
