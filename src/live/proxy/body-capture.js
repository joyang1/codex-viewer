/**
 * Request/response body capture and serialization utilities
 */

import { Buffer } from 'node:buffer';
import { isTextContentType, safeJsonParse, truncateText, toSafeText, maybeJsonText } from './utils.js';
import { extractMessageBody, extractUsage } from './message-extractor.js';

/**
 * Serialize captured body chunks
 * @param {Buffer[]} chunks
 * @param {number} totalBytes
 * @param {Record<string, string>} headers
 * @param {number} maxBodyBytes
 * @returns {{ body_text: string|null, body_base64: string|null, body_encoding: string, body_bytes: number, body_truncated: boolean }}
 */
export function serializeCapturedBody(chunks, totalBytes, headers, maxBodyBytes) {
  const contentType = headers['content-type'] || '';
  const bodyBuffer = chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
  const truncated = totalBytes > maxBodyBytes;

  if (isTextContentType(contentType)) {
    return {
      body_text: bodyBuffer.toString('utf8'),
      body_base64: null,
      body_encoding: 'utf8',
      body_bytes: totalBytes,
      body_truncated: truncated
    };
  }

  return {
    body_text: null,
    body_base64: bodyBuffer.toString('base64'),
    body_encoding: 'base64',
    body_bytes: totalBytes,
    body_truncated: truncated
  };
}

/**
 * Capture a chunk into chunks array with size tracking
 * @param {Buffer[]} chunks
 * @param {{ total: number, captured: number }} state
 * @param {Buffer|string} chunk
 * @param {number} maxBodyBytes
 */
export function captureChunk(chunks, state, chunk, maxBodyBytes) {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  state.total += buf.length;

  if (state.captured >= maxBodyBytes) {
    return;
  }

  const remaining = maxBodyBytes - state.captured;
  const slice = buf.length <= remaining ? buf : buf.subarray(0, remaining);
  chunks.push(slice);
  state.captured += slice.length;
}

/**
 * Enrich serialized body with JSON parsing and message extraction
 * @param {ReturnType<typeof serializeCapturedBody>} serializedBody
 * @param {Record<string, string>} headers
 * @param {{ maxJsonBytes?: number }} options
 * @returns {Object}
 */
export function enrichSerializedBody(serializedBody, headers, { maxJsonBytes = 256 * 1024 } = {}) {
  const bodyText = serializedBody?.body_text;
  const contentType = headers?.['content-type'] || '';

  if (typeof bodyText !== 'string') {
    return {
      ...serializedBody,
      body_json: null,
      body_json_truncated: false,
      body_preview: null,
      message_body: null,
      usage: null
    };
  }

  if (!maybeJsonText(bodyText, contentType)) {
    return {
      ...serializedBody,
      body_json: null,
      body_json_truncated: false,
      body_preview: truncateText(bodyText, 2400),
      message_body: null,
      usage: null
    };
  }

  if (Buffer.byteLength(bodyText, 'utf8') > maxJsonBytes) {
    return {
      ...serializedBody,
      body_json: null,
      body_json_truncated: true,
      body_preview: truncateText(bodyText, 2400),
      message_body: null,
      usage: null
    };
  }

  const parsed = safeJsonParse(bodyText);
  if (!parsed.ok) {
    return {
      ...serializedBody,
      body_json: null,
      body_json_truncated: false,
      body_preview: truncateText(bodyText, 2400),
      message_body: null,
      usage: null
    };
  }

  return {
    ...serializedBody,
    body_json: parsed.value,
    body_json_truncated: false,
    body_preview: null,
    message_body: extractMessageBody(parsed.value),
    usage: extractUsage(parsed.value)
  };
}

/**
 * Enrich WebSocket frame data
 * @param {Buffer|string} data
 * @param {boolean} isBinary
 * @param {number} maxBytes
 * @param {number} maxJsonBytes
 * @returns {Object}
 */
export function enrichWsFrame(data, isBinary, maxBytes, maxJsonBytes) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const clipped = buffer.length > maxBytes ? buffer.subarray(0, maxBytes) : buffer;

  if (isBinary) {
    return {
      body_text: null,
      body_base64: clipped.toString('base64'),
      body_bytes: buffer.length,
      body_truncated: buffer.length > maxBytes,
      is_binary: true,
      body_json: null,
      body_json_truncated: false,
      body_preview: null,
      message_body: null
    };
  }

  const bodyText = toSafeText(clipped);
  const parsed = enrichSerializedBody(
    {
      body_text: bodyText,
      body_base64: null,
      body_encoding: 'utf8',
      body_bytes: buffer.length,
      body_truncated: buffer.length > maxBytes
    },
    { 'content-type': 'application/json' },
    { maxJsonBytes }
  );

  return {
    ...parsed,
    is_binary: false
  };
}
