/**
 * Request/response body capture and serialization utilities
 */

import { Buffer } from 'node:buffer';
import zlib from 'node:zlib';
import { decodeZstdFrame } from './zstd.js';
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
  const contentEncoding = String(headers['content-encoding'] || '').trim().toLowerCase();

  if (contentEncoding && contentEncoding !== 'identity') {
    return {
      body_text: null, body_base64: bodyBuffer.toString('base64'), body_encoding: 'base64',
      body_bytes: totalBytes, body_truncated: truncated, content_encoding: contentEncoding
    };
  }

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
  const encodings = String(headers?.['content-encoding'] || '').toLowerCase().split(',').map(value => value.trim()).filter(value => value && value !== 'identity');
  if (encodings.length && serializedBody?.body_base64 != null && !serializedBody.body_truncated) {
    try {
      if (encodings.length > 4) throw new Error('Too many Content-Encoding layers');
      let decoded = Buffer.from(serializedBody.body_base64, 'base64');
      const decoders = { gzip: zlib.gunzipSync, br: zlib.brotliDecompressSync, deflate: zlib.inflateSync, zstd: zlib.zstdDecompressSync ?? decodeZstdFrame };
      for (const encoding of encodings.reverse()) {
        if (!Object.hasOwn(decoders, encoding) || typeof decoders[encoding] !== 'function') throw new Error(`Unsupported Content-Encoding ${encoding} in this Node.js runtime`);
        decoded = decoders[encoding](decoded, { maxOutputLength: Math.max(1, maxJsonBytes) });
      }
      // Keep exact compressed wire bytes separately; decoding is observation only.
      return enrichSerializedBody({ ...serializedBody, body_text: decoded.toString('utf8'), body_encoding: 'decoded-utf8',
        body_decoded: true, decoded_body_bytes: decoded.length }, { ...headers, 'content-encoding': '' }, { maxJsonBytes });
    } catch (error) {
      return { ...serializedBody, body_json: null, body_json_truncated: error.code === 'ERR_BUFFER_TOO_LARGE',
        body_decode_error: error.message, body_preview: null, message_body: null, usage: null };
    }
  }
  let bodyText = serializedBody?.body_text;
  if (bodyText == null && !encodings.length && serializedBody?.body_base64 && !serializedBody.body_truncated) {
    const bytes = Buffer.from(serializedBody.body_base64, 'base64');
    if (/^\s*\{/.test(bytes.toString('latin1', 0, 64))) {
      try {
        bodyText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        // Preserve opaque binary frames as bytes only.
      }
    }
  }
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

  if (serializedBody.body_truncated || Buffer.byteLength(bodyText, 'utf8') > maxJsonBytes) {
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

  try {
    return {
      ...serializedBody,
      body_json: parsed.value,
      body_json_truncated: false,
      body_preview: null,
      message_body: extractMessageBody(parsed.value),
      usage: extractUsage(parsed.value)
    };
  } catch {
    // Keep the wire bytes, but do not feed uncoercible fields back into trace extraction.
    return {
      ...serializedBody, body_json: null, body_json_truncated: false,
      body_decode_error: 'Invalid message or usage fields', body_preview: null, message_body: null, usage: null
    };
  }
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
    const wire = {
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
    const parsed = enrichSerializedBody(wire, {}, { maxJsonBytes });
    const type = parsed.body_json?.type;
    return (typeof type === 'string' && (type.startsWith('response.') || type === 'error')) || parsed.body_json_truncated
      ? parsed : wire;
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
