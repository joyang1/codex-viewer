/**
 * DirectBackendProxy - Core proxy class for intercepting codex CLI traffic
 *
 * This module provides a local HTTP/WebSocket proxy that intercepts requests
 * from the codex CLI and forwards them to upstream endpoints while capturing
 * all request/response data for visualization.
 */

import http from 'node:http';
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

import {
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_MAX_WS_BYTES,
  DEFAULT_MAX_JSON_BYTES,
  DEFAULT_OPENAI_ORIGIN,
  DEFAULT_CHATGPT_ORIGIN
} from './constants.js';

import {
  nowIso,
  toSafeText,
  redactHeaders,
  normalizeHeaders,
  getProxyAgent,
  sanitizeForwardHeaders,
  sanitizeBridgeHeaders,
  normalizeSlashes,
  isResponsesBridgePath
} from './utils.js';

import {
  serializeCapturedBody,
  captureChunk,
  enrichSerializedBody,
  enrichWsFrame
} from './body-capture.js';

import {
  resolveProxyTarget,
  getWsBaseUrl
} from './target-resolver.js';

import {
  summarizeProxyError,
  buildProxyErrorBody
} from './errors.js';

import {
  parseSseChunkBuffer,
  buildResponsesCreateBody
} from './sse-parser.js';

import {
  relayWsClose,
  flushPendingWsFrames
} from './ws-utils.js';

/**
 * @typedef {Object} ProxyStatus
 * @property {boolean} enabled
 * @property {string} mode
 * @property {string} host
 * @property {number} port
 * @property {string} base_url
 * @property {string} openai_origin
 * @property {string} chatgpt_origin
 */

/**
 * DirectBackendProxy - Main proxy class
 */
export class DirectBackendProxy {
  /**
   * @param {Object} options
   * @param {string} [options.host]
   * @param {number} [options.port]
   * @param {string} [options.openAiOrigin]
   * @param {string} [options.chatgptOrigin]
   * @param {number} [options.upstreamTimeoutMs]
   * @param {number} [options.maxBodyBytes]
   * @param {number} [options.maxWsBytes]
   * @param {number} [options.maxJsonBytes]
   * @param {function} [options.onEvent]
   * @param {function} [options.onError]
   * @param {function} [options.onUpstreamStatus]
   * @param {function} [options.getRunId]
   */
  constructor({
    host = '127.0.0.1',
    port = 39200,
    openAiOrigin = DEFAULT_OPENAI_ORIGIN,
    chatgptOrigin = DEFAULT_CHATGPT_ORIGIN,
    upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
    maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
    maxWsBytes = DEFAULT_MAX_WS_BYTES,
    maxJsonBytes = DEFAULT_MAX_JSON_BYTES,
    onEvent = () => {},
    onError = () => {},
    onUpstreamStatus = () => {},
    getRunId = () => 0
  } = {}) {
    this.host = String(host || '127.0.0.1');
    this.port = Number.parseInt(String(port || 39200), 10);
    this.openAiOrigin = String(openAiOrigin || DEFAULT_OPENAI_ORIGIN).replace(/\/$/, '');
    this.chatgptOrigin = String(chatgptOrigin || DEFAULT_CHATGPT_ORIGIN).replace(/\/$/, '');
    this.upstreamTimeoutMs = Number.parseInt(String(upstreamTimeoutMs), 10);
    this.maxBodyBytes = Number.parseInt(String(maxBodyBytes), 10);
    this.maxWsBytes = Number.parseInt(String(maxWsBytes), 10);
    this.maxJsonBytes = Number.parseInt(String(maxJsonBytes), 10);
    this.onEvent = onEvent;
    this.onError = onError;
    this.onUpstreamStatus = onUpstreamStatus;
    this.getRunId = getRunId;

    this.server = null;
    this.wsServer = null;
    this.listening = false;
    this.boundPort = null;
    this.eventSeq = 0;
  }

  /**
   * Get base URL for the proxy
   * @returns {string|null}
   */
  baseUrl() {
    if (!this.boundPort) {
      return null;
    }
    return `http://${this.host}:${this.boundPort}`;
  }

  /**
   * Get proxy status
   * @returns {ProxyStatus}
   */
  getStatus() {
    return {
      enabled: this.listening,
      mode: 'direct-proxy',
      host: this.host,
      port: this.boundPort,
      base_url: this.baseUrl(),
      openai_origin: this.openAiOrigin,
      chatgpt_origin: this.chatgptOrigin,
      upstream_timeout_ms: this.upstreamTimeoutMs,
      max_body_bytes: this.maxBodyBytes,
      max_ws_bytes: this.maxWsBytes,
      max_json_bytes: this.maxJsonBytes
    };
  }

  /**
   * Emit a network event
   * @param {Object} partial
   */
  emitNetworkEvent(partial) {
    this.eventSeq += 1;
    this.onEvent({
      id: `network-${this.getRunId()}-${this.eventSeq}`,
      timestamp: nowIso(),
      runId: this.getRunId(),
      category: 'network',
      ...partial
    });
  }

  /**
   * Start the proxy server
   * @returns {Promise<ProxyStatus>}
   */
  async start() {
    if (this.listening) {
      return this.getStatus();
    }

    this.wsServer = new WebSocketServer({ noServer: true });
    this.server = http.createServer((req, res) => {
      this.handleHttp(req, res);
    });

    this.server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });

    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('direct proxy start timeout')), 5000);
        this.server.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        this.server.listen(this.port, this.host, () => {
          clearTimeout(timer);
          resolve();
        });
      });
    } catch (error) {
      try { this.server?.close(); } catch { /* ignore */ }
      try { this.wsServer?.close(); } catch { /* ignore */ }
      this.server = null;
      this.wsServer = null;
      this.boundPort = null;
      this.listening = false;
      throw error;
    }

    this.boundPort = this.server.address()?.port || this.port;
    this.listening = true;
    return this.getStatus();
  }

  /**
   * Stop the proxy server
   */
  async stop() {
    if (!this.server || !this.listening) {
      return;
    }

    await new Promise((resolve) => {
      try {
        this.server.close(() => resolve());
      } catch {
        resolve();
      }
    });

    try { this.wsServer?.close(); } catch { /* ignore */ }
    this.server = null;
    this.wsServer = null;
    this.boundPort = null;
    this.listening = false;
  }

/**
   * Handle HTTP request
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   */
  handleHttp(req, res) {
    const reqId = randomUUID();
    const target = resolveProxyTarget(req.url || '/', {
      openAiOrigin: this.openAiOrigin,
      chatgptOrigin: this.chatgptOrigin
    });
    const targetUrl = target.url;
    const requestHeaders = redactHeaders(normalizeHeaders(req.headers || {}));
    const reqChunks = [];
    const reqSize = { total: 0, captured: 0 };

    const upstream = new URL(targetUrl);
    const headers = sanitizeForwardHeaders(req.headers || {});
    headers.host = upstream.host;

    const upstreamReq = https.request(
      {
        protocol: upstream.protocol,
        hostname: upstream.hostname,
        port: upstream.port || 443,
        method: req.method || 'GET',
        path: `${upstream.pathname}${upstream.search}`,
        headers,
        agent: getProxyAgent(targetUrl)
      },
      (upstreamRes) => {
        const responseHeaders = redactHeaders(normalizeHeaders(upstreamRes.headers || {}));
        const respChunks = [];
        const respSize = { total: 0, captured: 0 };

        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers || {});

        upstreamRes.on('data', (chunk) => {
          captureChunk(respChunks, respSize, chunk, this.maxBodyBytes);
          res.write(chunk);
        });

        upstreamRes.on('end', () => {
          res.end();
          this.onUpstreamStatus({
            state: 'ok',
            url: targetUrl,
            at: nowIso()
          });
          const captured = enrichSerializedBody(
            serializeCapturedBody(respChunks, respSize.total, responseHeaders, this.maxBodyBytes),
            responseHeaders,
            { maxJsonBytes: this.maxJsonBytes }
          );

          this.emitNetworkEvent({
            type: 'network.response',
            summary: `${upstreamRes.statusCode || '-'} ${req.method || 'GET'} ${targetUrl}`,
            request_id: reqId,
            method: req.method || 'GET',
            url: targetUrl,
            status: upstreamRes.statusCode || null,
            headers: responseHeaders,
            ...captured
          });
        });

        upstreamRes.on('error', (error) => {
          const detail = summarizeProxyError(error, targetUrl);
          this.onError(detail);
          this.onUpstreamStatus({
            state: 'error',
            url: targetUrl,
            at: nowIso(),
            ...detail
          });
          this.emitNetworkEvent({
            type: 'network.error',
            summary: `Upstream response error: ${detail.summary}`,
            request_id: reqId,
            url: targetUrl,
            message: detail.message,
            error_code: detail.code
          });
        });
      }
    );

    upstreamReq.setTimeout(this.upstreamTimeoutMs, () => {
      const error = new Error(`upstream request timeout after ${this.upstreamTimeoutMs}ms`);
      error.code = 'ETIMEDOUT';
      upstreamReq.destroy(error);
    });

    upstreamReq.on('error', (error) => {
      const detail = summarizeProxyError(error, targetUrl);
      this.onError(detail);
      this.onUpstreamStatus({
        state: 'error',
        url: targetUrl,
        at: nowIso(),
        ...detail
      });
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      }
      res.end(JSON.stringify(buildProxyErrorBody(detail, 502)));
      this.emitNetworkEvent({
        type: 'network.error',
        summary: `Upstream request error: ${detail.summary}`,
        request_id: reqId,
        method: req.method || 'GET',
        url: targetUrl,
        message: detail.message,
        error_code: detail.code
      });
    });

    req.on('data', (chunk) => {
      captureChunk(reqChunks, reqSize, chunk, this.maxBodyBytes);
      upstreamReq.write(chunk);
    });

    req.on('end', () => {
      upstreamReq.end();
      const captured = enrichSerializedBody(
        serializeCapturedBody(reqChunks, reqSize.total, requestHeaders, this.maxBodyBytes),
        requestHeaders,
        { maxJsonBytes: this.maxJsonBytes }
      );

      const messageCount = captured.message_body?.message_count;
      const suffix = Number.isFinite(messageCount) ? ` (messages:${messageCount})` : '';

      this.emitNetworkEvent({
        type: 'network.request',
        summary: `${req.method || 'GET'} ${targetUrl}${suffix}`,
        request_id: reqId,
        method: req.method || 'GET',
        url: targetUrl,
        headers: requestHeaders,
        ...captured
      });
    });

    req.on('error', (error) => {
      this.onError(error);
      try { upstreamReq.destroy(error); } catch { /* ignore */ }
    });
  }

  /**
   * Handle WebSocket upgrade request
   * @param {http.IncomingMessage} req
   * @param {stream.Duplex} socket
   * @param {Buffer} head
   */
  handleUpgrade(req, socket, head) {
    if (!this.wsServer) {
      socket.destroy();
      return;
    }

    this.wsServer.handleUpgrade(req, socket, head, (clientWs) => {
      this.handleWsConnection(clientWs, req);
    });
  }

  /**
   * Handle WebSocket connection
   * @param {WebSocket} clientWs
   * @param {http.IncomingMessage} req
   */
  handleWsConnection(clientWs, req) {
    const reqId = randomUUID();
    const pendingClientFrames = [];
    const target = resolveProxyTarget(req.url || '/', {
      openAiOrigin: this.openAiOrigin,
      chatgptOrigin: this.chatgptOrigin
    });

    if (isResponsesBridgePath(normalizeSlashes(new URL(String(req.url || '/'), 'http://localhost').pathname || '/'))) {
      this.handleResponsesBridgeWs(clientWs, req, reqId, target);
      return;
    }

    const targetWsUrl = `${getWsBaseUrl(target.origin)}${target.path}`;

    const wsHeaders = sanitizeForwardHeaders(req.headers || {});
    wsHeaders.host = new URL(target.origin).host;

    const upstreamWs = new WebSocket(targetWsUrl, {
      headers: wsHeaders,
      agent: getProxyAgent(targetWsUrl)
    });

    const timeoutId = setTimeout(() => {
      const error = new Error(`upstream websocket timeout after ${this.upstreamTimeoutMs}ms`);
      error.code = 'ETIMEDOUT';
      try { upstreamWs.terminate(); } catch { /* ignore */ }
      const detail = summarizeProxyError(error, targetWsUrl);
      this.onError(detail);
      this.onUpstreamStatus({
        state: 'error',
        url: targetWsUrl,
        at: nowIso(),
        ...detail
      });
      this.emitNetworkEvent({
        type: 'network.ws.error',
        summary: `WS server error: ${detail.summary}`,
        request_id: reqId,
        direction: 'server',
        url: targetWsUrl,
        message: detail.message,
        error_code: detail.code
      });
    }, this.upstreamTimeoutMs);

    this.emitNetworkEvent({
      type: 'network.ws.open',
      summary: `WS open ${targetWsUrl}`,
      request_id: reqId,
      url: targetWsUrl
    });

    upstreamWs.on('open', () => {
      clearTimeout(timeoutId);
      const flushed = flushPendingWsFrames(upstreamWs, pendingClientFrames);
      this.onUpstreamStatus({
        state: 'ok',
        url: targetWsUrl,
        at: nowIso()
      });
      if (flushed > 0) {
        this.emitNetworkEvent({
          type: 'network.ws.flush',
          summary: `WS flushed ${flushed} buffered frame(s) to ${targetWsUrl}`,
          request_id: reqId,
          direction: 'client_to_server',
          url: targetWsUrl,
          flushed_frames: flushed
        });
      }
    });

    clientWs.on('message', (data, isBinary) => {
      if (upstreamWs.readyState === WebSocket.OPEN) {
        upstreamWs.send(data, { binary: isBinary });
      } else if (upstreamWs.readyState === WebSocket.CONNECTING) {
        if (pendingClientFrames.length >= 64) {
          pendingClientFrames.shift();
        }
        pendingClientFrames.push({
          data: Buffer.isBuffer(data) ? Buffer.from(data) : String(data),
          isBinary
        });
      }

      this.emitNetworkEvent({
        type: 'network.ws.frame',
        summary: `WS client->upstream ${targetWsUrl}`,
        request_id: reqId,
        direction: 'client_to_server',
        url: targetWsUrl,
        ...enrichWsFrame(data, isBinary, this.maxWsBytes, this.maxJsonBytes)
      });
    });

    upstreamWs.on('message', (data, isBinary) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(data, { binary: isBinary });
      }

      this.emitNetworkEvent({
        type: 'network.ws.frame',
        summary: `WS upstream->client ${targetWsUrl}`,
        request_id: reqId,
        direction: 'server_to_client',
        url: targetWsUrl,
        ...enrichWsFrame(data, isBinary, this.maxWsBytes, this.maxJsonBytes)
      });
    });

    clientWs.on('close', (code, reason) => {
      clearTimeout(timeoutId);
      pendingClientFrames.length = 0;
      relayWsClose(upstreamWs, code, reason);
      this.emitNetworkEvent({
        type: 'network.ws.close',
        summary: `WS client close ${targetWsUrl}`,
        request_id: reqId,
        direction: 'client',
        close_code: code || null,
        close_reason: Buffer.isBuffer(reason) ? reason.toString('utf8') : String(reason || '')
      });
    });

    upstreamWs.on('close', (code, reason) => {
      clearTimeout(timeoutId);
      pendingClientFrames.length = 0;
      relayWsClose(clientWs, code, reason);
      this.emitNetworkEvent({
        type: 'network.ws.close',
        summary: `WS upstream close ${targetWsUrl}`,
        request_id: reqId,
        direction: 'server',
        close_code: code || null,
        close_reason: Buffer.isBuffer(reason) ? reason.toString('utf8') : String(reason || '')
      });
    });

    const handleWsError = (direction) => (error) => {
      clearTimeout(timeoutId);
      const detail = summarizeProxyError(error, targetWsUrl);
      this.onError(detail);
      if (direction === 'server') {
        this.onUpstreamStatus({
          state: 'error',
          url: targetWsUrl,
          at: nowIso(),
          ...detail
        });
      }
      this.emitNetworkEvent({
        type: 'network.ws.error',
        summary: `WS ${direction} error: ${detail.summary}`,
        request_id: reqId,
        direction,
        url: targetWsUrl,
        message: detail.message,
        error_code: detail.code
      });
    };

    clientWs.on('error', handleWsError('client'));
    upstreamWs.on('error', handleWsError('server'));
  }

  /**
   * Handle responses bridge WebSocket (SSE over WS)
   * @param {WebSocket} clientWs
   * @param {http.IncomingMessage} req
   * @param {string} reqId
   * @param {{ origin: string, path: string, url: string }} target
   */
  handleResponsesBridgeWs(clientWs, req, reqId, target) {
    const targetUrl = target.url;
    const targetHttp = new URL(targetUrl);
    const bridgeHeaders = sanitizeBridgeHeaders(req.headers || {});
    bridgeHeaders.host = targetHttp.host;

    let upstreamReq = null;
    let upstreamRes = null;
    let requestStarted = false;
    let requestFinished = false;
    let sseBuffer = '';

    const stopUpstream = (error) => {
      if (upstreamRes && typeof upstreamRes.destroy === 'function') {
        try { upstreamRes.destroy(error); } catch { /* ignore */ }
      }
      if (upstreamReq && typeof upstreamReq.destroy === 'function') {
        try { upstreamReq.destroy(error); } catch { /* ignore */ }
      }
    };

    const emitClientFrame = (payloadText) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(payloadText);
      }

      this.emitNetworkEvent({
        type: 'network.ws.frame',
        summary: `WS upstream->client ${targetUrl}`,
        request_id: reqId,
        direction: 'server_to_client',
        url: targetUrl,
        ...enrichWsFrame(payloadText, false, this.maxWsBytes, this.maxJsonBytes)
      });
    };

    const failBridge = (error) => {
      const detail = summarizeProxyError(error, targetUrl);
      this.onError(detail);
      this.onUpstreamStatus({
        state: 'error',
        url: targetUrl,
        at: nowIso(),
        ...detail
      });
      this.emitNetworkEvent({
        type: 'network.ws.error',
        summary: `WS bridge error: ${detail.summary}`,
        request_id: reqId,
        direction: 'server',
        url: targetUrl,
        message: detail.message,
        error_code: detail.code
      });
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            message: detail.summary
          })
        );
      }
      relayWsClose(clientWs, 1011, detail.summary);
    };

    this.emitNetworkEvent({
      type: 'network.ws.open',
      summary: `WS bridge open ${targetUrl}`,
      request_id: reqId,
      url: targetUrl
    });

    clientWs.on('message', (data, isBinary) => {
      const frameText = isBinary ? '' : toSafeText(data);

      this.emitNetworkEvent({
        type: 'network.ws.frame',
        summary: `WS client->bridge ${targetUrl}`,
        request_id: reqId,
        direction: 'client_to_server',
        url: targetUrl,
        ...enrichWsFrame(data, isBinary, this.maxWsBytes, this.maxJsonBytes)
      });

      if (requestStarted) {
        const parsed = JSON.parse(frameText);
        if (parsed?.type === 'response.cancel') {
          stopUpstream(new Error('response canceled by client'));
        }
        return;
      }

      const requestBody = buildResponsesCreateBody(frameText);
      if (!requestBody) {
        failBridge(new Error('invalid response.create websocket frame'));
        return;
      }

      requestStarted = true;
      const requestHeaders = redactHeaders(normalizeHeaders(bridgeHeaders));
      const requestBodyText = JSON.stringify(requestBody);
      const requestCaptured = enrichSerializedBody(
        {
          body_text: requestBodyText,
          body_base64: null,
          body_encoding: 'utf8',
          body_bytes: Buffer.byteLength(requestBodyText, 'utf8'),
          body_truncated: false
        },
        { 'content-type': 'application/json' },
        { maxJsonBytes: this.maxJsonBytes }
      );

      this.emitNetworkEvent({
        type: 'network.request',
        summary: `POST ${targetUrl}`,
        request_id: reqId,
        method: 'POST',
        url: targetUrl,
        headers: requestHeaders,
        ...requestCaptured
      });

      upstreamReq = https.request(
        {
          protocol: targetHttp.protocol,
          hostname: targetHttp.hostname,
          port: targetHttp.port || 443,
          method: 'POST',
          path: `${targetHttp.pathname}${targetHttp.search}`,
          headers: bridgeHeaders,
          agent: getProxyAgent(targetUrl)
        },
        (response) => {
          upstreamRes = response;
          this.onUpstreamStatus({
            state: 'ok',
            url: targetUrl,
            at: nowIso()
          });

          const responseHeaders = redactHeaders(normalizeHeaders(response.headers || {}));
          this.emitNetworkEvent({
            type: 'network.response',
            summary: `${response.statusCode || '-'} POST ${targetUrl}`,
            request_id: reqId,
            method: 'POST',
            url: targetUrl,
            status: response.statusCode || null,
            headers: responseHeaders,
            body_text: null,
            body_base64: null,
            body_encoding: 'utf8',
            body_bytes: null,
            body_truncated: false,
            body_json: null,
            body_json_truncated: false,
            body_preview: null,
            message_body: null,
            usage: null
          });

          response.setEncoding('utf8');
          response.on('data', (chunk) => {
            sseBuffer += chunk;
            const parsed = parseSseChunkBuffer(sseBuffer);
            sseBuffer = parsed.remaining;

            for (const eventText of parsed.events) {
              if (!eventText || eventText === '[DONE]') {
                continue;
              }
              emitClientFrame(eventText);
            }
          });

          response.on('end', () => {
            requestFinished = true;
            if (sseBuffer.trim()) {
              const parsed = parseSseChunkBuffer(`${sseBuffer}\n\n`);
              sseBuffer = '';
              for (const eventText of parsed.events) {
                if (!eventText || eventText === '[DONE]') {
                  continue;
                }
                emitClientFrame(eventText);
              }
            }
            relayWsClose(clientWs, 1000, '');
          });

          response.on('error', failBridge);
        }
      );

      upstreamReq.setTimeout(this.upstreamTimeoutMs, () => {
        const error = new Error(`upstream request timeout after ${this.upstreamTimeoutMs}ms`);
        error.code = 'ETIMEDOUT';
        stopUpstream(error);
      });

      upstreamReq.on('error', failBridge);
      upstreamReq.end(requestBodyText);
    });

    clientWs.on('close', (code, reason) => {
      if (!requestFinished) {
        stopUpstream(new Error('client websocket closed'));
      }
      this.emitNetworkEvent({
        type: 'network.ws.close',
        summary: `WS client close ${targetUrl}`,
        request_id: reqId,
        direction: 'client',
        close_code: code || null,
        close_reason: Buffer.isBuffer(reason) ? reason.toString('utf8') : String(reason || '')
      });
    });

    clientWs.on('error', (error) => {
      stopUpstream(error);
      this.emitNetworkEvent({
        type: 'network.ws.error',
        summary: `WS client error: ${String(error?.message || error)}`,
        request_id: reqId,
        direction: 'client',
        url: targetUrl,
        message: String(error?.message || error || 'unknown client websocket error'),
        error_code: error?.code || null
      });
    });
  }
}
