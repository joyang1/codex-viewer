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
import { WebSocketServer } from 'ws';
import {
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_MAX_WS_BYTES,
  DEFAULT_MAX_JSON_BYTES,
  DEFAULT_OPENAI_ORIGIN,
  DEFAULT_CHATGPT_ORIGIN
} from './constants.js';
import { nowIso, redactHeaders, normalizeHeaders, getProxyAgent, sanitizeForwardHeaders, endToEndHeaders } from './utils.js';
import { serializeCapturedBody, captureChunk, enrichSerializedBody } from './body-capture.js';
import { resolveProxyTarget } from './target-resolver.js';
import { summarizeProxyError, buildProxyErrorBody } from './errors.js';
import { relayWebSocket } from './ws-relay.js';
import { upstreamTls } from './trust.js';

function notify(callback) {
  try {
    callback();
  } catch {
    // Observation failures must not interrupt forwarding or other observers.
  }
}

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
   * @param {function} [options.getAppRunId]
   */
  constructor({
    host = '127.0.0.1',
    port = 39200,
    openAiOrigin = DEFAULT_OPENAI_ORIGIN,
    chatgptOrigin = DEFAULT_CHATGPT_ORIGIN,
    upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
    responseTimeoutMs = 180000,
    maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
    maxWsBytes = DEFAULT_MAX_WS_BYTES,
    maxJsonBytes = DEFAULT_MAX_JSON_BYTES,
    onEvent = () => {},
    onError = () => {},
    onUpstreamStatus = () => {},
    getRunId = () => 0,
    getAppRunId = getRunId
  } = {}) {
    this.host = String(host || '127.0.0.1');
    this.port = Number.parseInt(String(port ?? 39200), 10);
    this.openAiOrigin = String(openAiOrigin || DEFAULT_OPENAI_ORIGIN).replace(/\/$/, '');
    this.chatgptOrigin = String(chatgptOrigin || DEFAULT_CHATGPT_ORIGIN).replace(/\/$/, '');
    this.upstreamTimeoutMs = Number.parseInt(String(upstreamTimeoutMs), 10);
    this.maxBodyBytes = Number.parseInt(String(maxBodyBytes), 10);
    this.maxWsBytes = Number.parseInt(String(maxWsBytes), 10);
    this.maxJsonBytes = Number.parseInt(String(maxJsonBytes), 10);
    this.onEvent = onEvent;
    this.onError = onError;
    this.onUpstreamStatus = onUpstreamStatus;
    this.getAppRunId = getAppRunId;
    this.getRunId = getRunId;

    this.server = null;
    this.wsServer = null;
    this.listening = false;
    this.boundPort = null;
    this.eventSeq = 0;
    this.responseTimeoutMs = Number(responseTimeoutMs) || 180000;
    this.relays = new Set();
    this.providerRoutes = new Map();
  }

  // Only register destinations read by the server from its own Codex config.
  // An existing terminal must never be redirected by a later config change.
  providerBase(runId, base) {
    if (!base) return this.baseUrl() + '/_cv/' + runId;
    let key = this.providerRoutes.get(base);
    if (!key) {
      key = randomUUID();
      this.providerRoutes.set(base, key);
    }
    return this.baseUrl() + '/_provider/' + key + '/' + runId;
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
      response_timeout_ms: this.responseTimeoutMs,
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
    const runId = partial.runId ?? this.getRunId();
    const event = {
      id: `network-${runId}-${this.eventSeq}`,
      timestamp: nowIso(),
      runId,
      category: 'network',
      ...partial
    };
    notify(() => this.onEvent(event));
  }

  target(req) {
    if (req.url.startsWith('/_provider/')) {
      const incoming = new URL(req.url, this.baseUrl());
      const route = /^\/_provider\/([\w-]+)\/(\d+|app)(\/.*)$/.exec(incoming.pathname);
      const base = route && [...this.providerRoutes].find(([, key]) => key === route[1])?.[0];
      if (!base) throw new Error('Unknown provider route');
      const endpoint = route[3];
      const upstream = new URL(base + endpoint + incoming.search);
      if (upstream.origin === this.baseUrl()) throw new Error('Recursive provider route');
      return {
        ...(route[2] === 'app' ? { appServer: true } : { runId: Number(route[2]) }),
        providerPath: endpoint,
        transportUrl: upstream.href,
        url: upstream.origin + '/[configured]' + endpoint,
        capture: /^\/(?:responses|chat\/completions|compact|realtime)(?:\/|$)/.test(endpoint)
      };
    }
    const target = resolveProxyTarget(req.url, {
      openAiOrigin: this.openAiOrigin,
      chatgptOrigin: this.chatgptOrigin,
      headers: req.headers
    });
    // Match the mapped API root, not names inside MCP or other side routes.
    target.capture = /^\/(?:v1|backend-api(?:\/codex)?)\/(?:responses|chat\/completions|compact|realtime)(?:\/|$)/.test(
      target.path.split('?', 1)[0]
    );
    return target;
  }

  reportError(detail, url, runId) {
    notify(() => this.onError(detail));
    notify(() => this.onUpstreamStatus({ state: 'error', url, runId, at: nowIso(), ...detail }));
  }

  reportOk(url, runId) {
    notify(() => this.onUpstreamStatus({ state: 'ok', url, runId, at: nowIso() }));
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
      try {
        this.server?.close();
      } catch {
        /* ignore */
      }
      try {
        this.wsServer?.close();
      } catch {
        /* ignore */
      }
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

    for (const stop of this.relays) stop();
    await new Promise((resolve) => {
      try {
        this.server.close(() => resolve());
        this.server.closeAllConnections?.();
      } catch {
        resolve();
      }
    });

    try {
      this.wsServer?.close();
    } catch {
      /* ignore */
    }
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
    let target;
    try {
      target = this.target(req);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const { url, capture, runId = target.appServer ? this.getAppRunId() : this.getRunId() } = target;
    const upstream = new URL(target.transportUrl || url);
    const request_id = randomUUID();
    const method = req.method || 'GET';
    const meta = { request_id, runId, method, url };
    if (target.providerPath) meta.provider_path = target.providerPath;
    const tunnel = new AbortController();
    let upstreamReq,
      timer,
      finished = false;
    const cleanup = () => {
      finished = true;
      clearTimeout(timer);
      this.relays.delete(abort);
    };
    const destroyUpstream = () => {
      if (!upstreamReq?.socket) tunnel.abort();
      upstreamReq?.destroy();
    };
    const abort = () => {
      cleanup();
      destroyUpstream();
      res.destroy();
    };
    const fail = (error) => {
      if (finished) return;
      cleanup();
      destroyUpstream();
      const detail = summarizeProxyError(error, url);
      if (!res.headersSent) {
        res.writeHead(detail.status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(buildProxyErrorBody(detail, detail.status)));
      } else res.destroy();
      if (capture) {
        this.reportError(detail, url, runId);
        this.emitNetworkEvent({
          ...meta,
          type: 'network.error',
          summary: detail.summary,
          message: detail.message,
          status: detail.status,
          error_code: detail.code,
          retryable: detail.retryable
        });
      }
    };
    const timeout = () => fail(Object.assign(new Error('Upstream timeout'), { code: 'ETIMEDOUT' }));
    const observe = (stream, partial) => {
      if (!capture) return;
      const headers = redactHeaders(normalizeHeaders(stream.headers));
      const chunks = [],
        size = { total: 0, captured: 0 };
      stream.on('data', (chunk) => captureChunk(chunks, size, chunk, this.maxBodyBytes));
      stream.on('end', () => {
        if (finished) return;
        const body = enrichSerializedBody(
          serializeCapturedBody(chunks, size.total, headers, this.maxBodyBytes),
          headers,
          { maxJsonBytes: this.maxJsonBytes }
        );
        this.emitNetworkEvent({ ...meta, ...partial, headers, ...body });
      });
    };
    try {
      const secure = upstream.protocol === 'https:';
      upstreamReq = (secure ? https : http).request(upstream, {
        method,
        headers: { ...sanitizeForwardHeaders(req.headers), host: upstream.host },
        agent: getProxyAgent(upstream.href, tunnel.signal),
        ...(secure ? upstreamTls() : {})
      });
    } catch (error) {
      fail(error);
      return;
    }
    this.relays.add(abort);
    timer = setTimeout(timeout, this.upstreamTimeoutMs);
    upstreamReq.on('socket', (socket) => {
      const ready = () => {
        clearTimeout(timer);
        if (!finished) upstreamReq.setTimeout(this.responseTimeoutMs, timeout);
      };
      // A TLS socket wrapping an established CONNECT tunnel is already TCP-connected.
      if (socket.encrypted && !socket.authorized) socket.once('secureConnect', ready);
      else if (socket.connecting) socket.once('connect', ready);
      else ready();
    });
    upstreamReq.on('error', fail);
    const invalidStatus = () => fail(Object.assign(new Error('Invalid upstream HTTP status'), {
      code: 'INVALID_UPSTREAM_STATUS'
    }));
    // A 101 with Upgrade bypasses the normal response callback entirely.
    upstreamReq.on('upgrade', (_incoming, socket) => {
      socket.destroy();
      invalidStatus();
    });
    upstreamReq.on('response', (incoming) => {
      clearTimeout(timer);
      incoming.on('error', fail);
      incoming.on('aborted', () => fail(Object.assign(new Error('Response aborted'), { code: 'ECONNRESET' })));
      const status = incoming.statusCode;
      if (!Number.isInteger(status) || status < 200 || status > 599) return invalidStatus();
      res.writeHead(status, endToEndHeaders(incoming.headers));
      incoming.pipe(res);
      observe(incoming, { type: 'network.response', summary: status + ' ' + method + ' ' + url, status });
      incoming.on('end', () => {
        if (finished) return;
        cleanup();
        if (capture && status >= 200 && status < 300) this.reportOk(url, runId);
        else if (capture && status >= 400)
          this.reportError(
            summarizeProxyError(
              Object.assign(new Error('Upstream HTTP ' + status), { code: 'HTTP_' + status, statusCode: status }),
              url
            ),
            url,
            runId
          );
      });
    });
    res.on('close', () => {
      if (!finished && !res.writableFinished) abort();
    });
    req.on('error', abort);
    req.pipe(upstreamReq);
    observe(req, { type: 'network.request', summary: method + ' ' + url });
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
    let target;
    try {
      target = this.target(req);
    } catch {
      clientWs.close(1008, 'Invalid URL');
      return;
    }
    relayWebSocket(this, clientWs, req, target);
  }
}
