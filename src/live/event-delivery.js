import { setImmediate as yieldIO, setTimeout as wait } from 'node:timers/promises';
import { Readable } from 'node:stream';
import { WebSocket } from 'ws';

// Keep the model-facing payload intact; fetch the duplicate raw wire bytes only on demand.
export function projectEvent(event) {
  if (
    event.category !== 'network' ||
    (event.body_bytes || event.body_text?.length || event.body_base64?.length || 0) < 65536
  )
    return event;
  const { body_text, body_base64, body_json, message_body, ...meta } = event;
  return {
    ...meta,
    deferred_body: true,
    body_json: body_json
      ? {
          type: body_json.type,
          previous_response_id: body_json.previous_response_id,
          generate: body_json.generate,
          client_metadata: body_json.client_metadata,
          response_id: body_json.response_id
        }
      : null
  };
}

function snapshotPrefix(meta) {
  const json = JSON.stringify(meta);
  return (json === '{}' ? '{' : json.slice(0, -1) + ',') + '"events":[';
}

export function streamSnapshot(res, meta, events) {
  const retained = events.slice();
  const prefix = snapshotPrefix(meta);
  async function* chunks() {
    let buffer = prefix;
    for (const [index, event] of retained.entries()) {
      if (res.destroyed) return;
      buffer += (index ? ',' : '') + JSON.stringify(event);
      if (buffer.length >= 128 * 1024) {
        yield buffer;
        buffer = '';
        await yieldIO();
      }
    }
    yield buffer + ']}';
  }
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  const stream = Readable.from(chunks());
  stream.on('error', () => res.destroy());
  res.once('close', () => stream.destroy());
  stream.pipe(res);
}

export function createDelivery(sockets) {
  const compact = new WeakSet();
  const catchingUp = new WeakMap();
  const highWater = 2 * 1024 * 1024;
  async function drain(ws) {
    while (ws.readyState === WebSocket.OPEN && ws.bufferedAmount > highWater) await wait(20);
  }
  function send(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN) return;
    const backlog = catchingUp.get(ws);
    if (!backlog && ws.bufferedAmount > 32 * 1024 * 1024) {
      ws.close(1013, 'Reconnect for fresh capture');
      return;
    }
    const wire = typeof payload === 'string' ? payload : JSON.stringify(payload);
    if (!backlog) return ws.send(wire);
    backlog.size += Buffer.byteLength(wire);
    if (backlog.size > 16 * 1024 * 1024) ws.close(1013, 'Snapshot backlog exceeded');
    else backlog.messages.push(wire);
  }
  function broadcast(payload) {
    let wire, reduced;
    for (const socket of sockets) {
      if (compact.has(socket) && payload.type === 'codex.event') {
        reduced ??= JSON.stringify({ ...payload, event: projectEvent(payload.event) });
        send(socket, reduced);
      } else {
        wire ??= JSON.stringify(payload);
        send(socket, wire);
      }
    }
  }
  async function snapshot(ws, meta, events, light) {
    if (!light) return send(ws, { ...meta, events });
    compact.add(ws);
    const backlog = { messages: [], size: 0 };
    catchingUp.set(ws, backlog);
    // Freeze the list, not its bodies. Keep live events ordered behind this replay.
    try {
      const prefix = snapshotPrefix(meta);
      let chunk = [],
        bytes = 0;
      for (const event of events.slice()) {
        const row = JSON.stringify(projectEvent(event));
        chunk.push(row);
        bytes += Buffer.byteLength(row);
        if (bytes < 256 * 1024 && chunk.length < 200) continue;
        if (ws.bufferedAmount > highWater) await drain(ws);
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send('{"type":"snapshot.chunk","events":[' + chunk.join(',') + ']}');
        chunk = [];
        bytes = 0;
        await yieldIO();
      }
      // The last chunk may itself be a large model request. Keep queueing live
      // events until it drains, just as between intermediate chunks.
      if (ws.bufferedAmount > highWater) await drain(ws);
      if (ws.readyState !== WebSocket.OPEN) return;
      catchingUp.delete(ws);
      send(ws, prefix + chunk.join(',') + ']}');
      for (const wire of backlog.messages) send(ws, wire);
    } catch {
      ws.close(1011, 'Snapshot unavailable');
    } finally {
      catchingUp.delete(ws);
    }
  }
  return { snapshot, broadcast, send };
}
