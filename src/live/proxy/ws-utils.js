/**
 * WebSocket-related utilities
 */

import { Buffer } from 'node:buffer';
import { WebSocket } from 'ws';
import { normalizeWsClosePayload } from './utils.js';
import { MAX_PENDING_WS_FRAMES } from './constants.js';

/**
 * Relay WebSocket close to another socket
 * @param {WebSocket} socket
 * @param {unknown} code
 * @param {unknown} reason
 */
export function relayWsClose(socket, code, reason) {
  if (!socket) {
    return;
  }

  if (socket.readyState !== WebSocket.OPEN && socket.readyState !== WebSocket.CONNECTING) {
    return;
  }

  const normalized = normalizeWsClosePayload(code, reason);

  try {
    if (normalized.code == null) {
      socket.close();
      return;
    }

    if (normalized.reason) {
      socket.close(normalized.code, normalized.reason);
      return;
    }

    socket.close(normalized.code);
  } catch {
    try {
      socket.close();
    } catch {
      // ignore
    }
  }
}

/**
 * Flush pending WebSocket frames to socket
 * @param {WebSocket} socket
 * @param {Array<{ data: string|Buffer, isBinary: boolean }>} pendingFrames
 * @returns {number}
 */
export function flushPendingWsFrames(socket, pendingFrames) {
  if (!socket || socket.readyState !== WebSocket.OPEN || !Array.isArray(pendingFrames) || pendingFrames.length === 0) {
    return 0;
  }

  let sent = 0;
  while (pendingFrames.length > 0 && socket.readyState === WebSocket.OPEN) {
    const frame = pendingFrames.shift();
    if (!frame) {
      continue;
    }
    socket.send(frame.data, { binary: frame.isBinary });
    sent += 1;
  }
  return sent;
}

/**
 * Clone WebSocket frame data
 * @param {unknown} data
 * @param {boolean} isBinary
 * @returns {string|Buffer}
 */
export function cloneWsFrameData(data, isBinary) {
  if (isBinary) {
    return Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(data || []);
  }
  return Buffer.isBuffer(data) ? data.toString('utf8') : String(data ?? '');
}

/**
 * Buffer WebSocket frame during connection
 * @param {Array<{ data: string|Buffer, isBinary: boolean }>} pendingFrames
 * @param {unknown} data
 * @param {boolean} isBinary
 */
export function bufferWsFrame(pendingFrames, data, isBinary) {
  if (pendingFrames.length >= MAX_PENDING_WS_FRAMES) {
    pendingFrames.shift();
  }
  pendingFrames.push({
    data: cloneWsFrameData(data, isBinary),
    isBinary
  });
}
