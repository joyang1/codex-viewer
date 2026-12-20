import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { MAX_PENDING_WS_FRAMES } from './constants.js';
import { sanitizeForwardHeaders, getProxyAgent } from './utils.js';
import { enrichWsFrame } from './body-capture.js';
import { relayWsClose, flushPendingWsFrames } from './ws-utils.js';
import { getWsBaseUrl } from './target-resolver.js';
import { summarizeProxyError, buildProxyErrorBody } from './errors.js';
import { upstreamTls } from './trust.js';

const terminalTypes = new Set([
  'response.completed', 'response.done', 'response.failed', 'response.cancelled', 'response.incomplete', 'error'
]);

// Deltas often identify only the output item. Keep bounded history for late frames
// separately from the list of requests that can still time out.
export function createExchangeTracker(connectionId) {
  const pending = [];
  const owners = new Map();
  const items = new Map();
  const creates = new Map();
  const fallback = { request_id: connectionId };
  function remember(map, id, entry) {
    if (typeof id !== 'string' || !id || id.length > 512) return;
    map.set(id, entry);
    if (map.size > 512) map.delete(map.keys().next().value);
  }
  return {
    pending,
    track(body, sent) {
      if (sent && body?.type === 'response.create') {
        const entry = {
          request_id: randomUUID(),
          thread_id: body?.client_metadata?.thread_id,
          turn_id: body?.client_metadata?.turn_id,
          phase: body?.generate === false ? 'setup' : 'generation',
          activity: Date.now()
        };
        pending.push(entry);
        remember(creates, body.event_id, entry);
        return entry;
      }
      const type = body?.type;
      if (typeof type !== 'string' || (!type.startsWith('response.') && type !== 'error')) return fallback;
      const terminal = terminalTypes.has(type);
      const id = body.response?.id || body.response_id || body.error?.response_id;
      const itemId = body.item?.id || body.item_id;
      const metadata = body.response?.client_metadata || body.response?.metadata || body.client_metadata;
      let entry = id ? owners.get(id) || pending.find((item) => item.response_id === id) : items.get(itemId);
      if (!entry && type === 'error' && body.error?.event_id) {
        entry = creates.get(body.error.event_id);
        if (!entry) return fallback;
      }
      if (!entry && !sent && (metadata?.turn_id || metadata?.thread_id)) {
        const matches = pending.filter((item) =>
          (!metadata.turn_id || item.turn_id === metadata.turn_id) &&
          (!metadata.thread_id || item.thread_id === metadata.thread_id) &&
          (!id || !item.response_id)
        );
        if (matches.length === 1) entry = matches[0];
        else if (!matches.length) return fallback;
      }
      // Only creation is ordered. Never assign an unknown late delta or an
      // ambiguous terminal frame to the queue head.
      if (!entry && !sent && (type === 'response.created' || (id && terminal))) {
        const unbound = pending.filter((item) => !item.response_id);
        if (type === 'response.created' || unbound.length === 1) entry = unbound[0];
      }
      if (!entry && !id && pending.length === 1) entry = pending[0];
      if (!entry) return fallback;
      const index = pending.indexOf(entry);
      if (sent || index < 0) return entry;
      if (id && !entry.response_id) {
        entry.response_id = id;
        remember(owners, id, entry);
      }
      remember(items, itemId, entry);
      entry.activity = Date.now();
      if (terminal) {
        if (Array.isArray(body.response?.output)) {
          for (const item of body.response.output) remember(items, item?.id, entry);
        }
        pending.splice(index, 1);
      }
      return entry;
    }
  };
}

export function relayWebSocket(proxy, client, req, target) {
  const connection_id = randomUUID();
  let runId = target.appServer ? proxy.getAppRunId() : target.runId ?? proxy.getRunId();
  const url = getWsBaseUrl(target.url);
  const transportUrl = target.transportUrl ? getWsBaseUrl(target.transportUrl) : url;
  const headers = sanitizeForwardHeaders(req.headers);
  for (const key of Object.keys(headers)) if (key.startsWith('sec-websocket-')) delete headers[key];
  const queue = [];
  const exchanges = createExchangeTracker(connection_id);
  let upstream,
    tunnel,
    deadline,
    handshake,
    retry,
    queuedBytes = 0,
    closed = false,
    attempts = 0;
  const emit = (data, entry) => {
    if (!target.capture) return;
    const { activity, ...ids } = entry || { request_id: connection_id };
    proxy.emitNetworkEvent({ connection_id, runId, url, provider_path: target.providerPath, ...ids, ...data });
  };
  function emitError(detail, direction, entry) {
    emit({
      type: 'network.ws.error',
      direction,
      summary: detail.summary,
      message: detail.message,
      error_code: detail.code,
      retryable: detail.retryable,
      status: detail.status
    }, entry);
  }
  function finish(direction, code, reason, error) {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    clearTimeout(retry);
    clearTimeout(handshake);
    tunnel?.abort();
    queue.length = 0;
    proxy.relays.delete(stop);
    if (error && target.capture) {
      const detail = summarizeProxyError(error, url);
      if (direction === 'server') {
        proxy.reportError(detail, url, runId);
        if (client.readyState === WebSocket.OPEN && !detail.retryable) {
          client.send(JSON.stringify({ type: 'error', ...buildProxyErrorBody(detail, detail.status) }));
        }
      }
      emitError(detail, direction, exchanges.pending.length === 1 ? exchanges.pending[0] : null);
    }
    emit({
      type: 'network.ws.close',
      direction,
      summary: 'WS ' + direction + ' close ' + url,
      close_code: code,
      close_reason: String(reason || ''),
      unfinished: exchanges.pending.length
    });
    if (upstream?.readyState === WebSocket.CONNECTING || error) upstream?.terminate();
    else relayWsClose(upstream, code, reason);
    relayWsClose(client, code, reason);
  }
  const stop = () => {
    finish('proxy', 1001, 'Proxy shutdown');
    upstream?.terminate();
    client.terminate();
  };
  const fail = (error) => finish('server', 1011, 'Upstream unavailable', error);
  function watch() {
    clearTimeout(deadline);
    deadline = null;
    if (closed || upstream?.readyState !== WebSocket.OPEN || upstream.isPaused) return;
    const { pending } = exchanges;
    while (pending.length) {
      const oldest = pending.reduce((a, b) => a.activity <= b.activity ? a : b);
      const remaining = oldest.activity + proxy.responseTimeoutMs - Date.now();
      if (remaining > 0) {
        deadline = setTimeout(watch, remaining);
        deadline.unref();
        return;
      }
      const error = Object.assign(new Error('No upstream response activity'), { code: 'ETIMEDOUT' });
      if (pending.length === 1) return fail(error);
      // A socket close or a synthetic error on the wire would abort other turns.
      pending.splice(pending.indexOf(oldest), 1);
      emitError(summarizeProxyError(error, url), 'server', oldest);
    }
  }
  function observe(data, binary, sent) {
    if (!target.capture) return;
    const frame = enrichWsFrame(data, binary, proxy.maxWsBytes, proxy.maxJsonBytes);
    const clipped = !binary && (frame.body_truncated || frame.body_json_truncated || frame.body_decode_error);
    const entry = clipped && !sent && exchanges.pending.length === 1
      ? exchanges.pending[0] : exchanges.track(frame.body_json, sent);
    // A resident app-server may reuse this socket across user turns. Bind
    // the exchange once; late responses retain the original entry's run ID.
    if (target.appServer && sent && frame.body_json?.type === 'response.create') {
      runId = entry.runId = proxy.getAppRunId(entry);
    }
    // A clipped text frame may itself have ended an exchange. Once correlation
    // is lost, drop speculative deadlines, not the connection or its bytes.
    if (clipped || exchanges.pending.length > MAX_PENDING_WS_FRAMES) {
      exchanges.pending.length = 0;
    }
    if (!deadline || !exchanges.pending.length) watch();
    emit(
      {
        type: 'network.ws.frame',
        summary: (sent ? 'WS client->upstream ' : 'WS upstream->client ') + url,
        direction: sent ? 'client_to_server' : 'server_to_client',
        ...frame
      },
      entry
    );
    if (!sent && ['response.completed', 'response.done'].includes(frame.body_json?.type) &&
        !['failed', 'cancelled', 'incomplete'].includes(frame.body_json.response?.status)) {
      proxy.reportOk(url, entry.runId ?? runId);
    }
  }

  proxy.relays.add(stop);
  client.on('close', (code, reason) => finish('client', code, reason));
  client.on('error', (err) => finish('client', 1011, 'Client disconnected', err));
  client.on('message', (data, isBinary) => {
    if (closed) return;
    if (upstream?.readyState === WebSocket.OPEN) {
      if (upstream.bufferedAmount > 4 * 1024 * 1024) client.pause();
      upstream.send(data, { binary: isBinary }, () => {
        if (!closed && client.isPaused && upstream.bufferedAmount < 1024 * 1024) client.resume();
      });
    } else {
      if (queue.length >= MAX_PENDING_WS_FRAMES || (queuedBytes += data.length) > 64 * 1024 * 1024)
        return finish('proxy', 1013, 'Upstream queue full');
      queue.push({ data, isBinary });
    }
    observe(data, isBinary, true);
  });
  function connect() {
    if (closed) return;
    attempts++;
    let socket;
    // ws.terminate() cannot reach an Agent's pending CONNECT before socket assignment.
    tunnel = new AbortController();
    try {
      socket = new WebSocket(transportUrl, client.protocol || [], {
        headers,
        agent: getProxyAgent(transportUrl, tunnel.signal),
        handshakeTimeout: proxy.upstreamTimeoutMs,
        ...(url.startsWith('wss:') ? upstreamTls() : {})
      });
    } catch (e) {
      fail(e);
      return;
    }
    upstream = socket;
    // Cover DNS and CONNECT as well as the WebSocket upgrade itself.
    handshake = setTimeout(
      () => fail(Object.assign(new Error('Upstream handshake timeout'), { code: 'ETIMEDOUT' })),
      proxy.upstreamTimeoutMs
    );
    let opened = false;
    socket.on('open', () => {
      if (closed || socket !== upstream) return socket.terminate();
      clearTimeout(handshake);
      tunnel = null;
      opened = true;
      const flushed = flushPendingWsFrames(socket, queue);
      for (const entry of exchanges.pending) entry.activity = Date.now();
      watch();
      if (flushed)
        emit({
          type: 'network.ws.flush',
          summary: 'WS flushed ' + flushed + ' buffered frames',
          flushed_frames: flushed
        });
    });
    socket.on('message', (data, binary) => {
      if (closed || socket !== upstream) return;
      if (client.readyState === WebSocket.OPEN) {
        if (client.bufferedAmount > 4 * 1024 * 1024) socket.pause();
        client.send(data, { binary }, () => {
          if (!closed && socket.isPaused && client.bufferedAmount < 1024 * 1024) {
            socket.resume();
            for (const entry of exchanges.pending) entry.activity = Date.now();
            watch();
          }
        });
      }
      observe(data, binary, false);
    });
    socket.on('unexpected-response', (_req, res) => {
      res.resume();
      if (closed || socket !== upstream) return;
      fail(
        Object.assign(new Error('Upstream WebSocket HTTP ' + res.statusCode), {
          statusCode: res.statusCode,
          code: 'HTTP_' + res.statusCode
        })
      );
    });
    socket.on('error', (error) => {
      if (closed || socket !== upstream) return;
      if (/opening handshake has timed out/i.test(error.message)) error.code = 'ETIMEDOUT';
      // Only reconnect before any application bytes could have reached the server.
      if (!opened && attempts === 1 && ['ECONNRESET', 'EAI_AGAIN', 'EPIPE'].includes(error.code)) {
        clearTimeout(handshake);
        upstream = null;
        tunnel.abort();
        emit({ type: 'network.ws.retry', summary: 'Retrying upstream handshake', error_code: error.code });
        retry = setTimeout(connect, 200);
      } else fail(error);
    });
    socket.on('close', (code, reason) => {
      if (closed || socket !== upstream) return;
      const lost = code === 1006;
      finish(
        'server',
        lost ? 1011 : code,
        reason,
        lost ? Object.assign(new Error('Upstream WebSocket closed'), { code: 'ECONNRESET' }) : null
      );
    });
  }
  emit({ type: 'network.ws.open', summary: 'WS open ' + url });
  connect();
}
