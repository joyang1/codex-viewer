/**
 * Shared utility functions for proxy module
 */

import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { BlockList, isIP } from 'node:net';
import { URL } from 'node:url';
import { upstreamTls } from './trust.js';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { MAX_WS_CLOSE_REASON_BYTES, WS_CLOSE_CODE_RANGES } from './constants.js';

// Cached system proxy settings
let cachedSystemProxySettings = undefined;
const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8);
loopback.addAddress('::1', 'ipv6');

/**
 * @returns {string} Current timestamp in ISO format
 */
export function nowIso() {
  return new Date().toISOString();
}

/**
 * Convert value to safe text string
 * @param {unknown} value
 * @returns {string}
 */
export function toSafeText(value) {
  if (typeof value === 'string') {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('utf8');
  }
  return String(value ?? '');
}

/**
 * Convert value to number, with fallback to 0
 * @param {unknown} value
 * @returns {number}
 */
export function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Parse scutil proxy configuration output (macOS)
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseScutilProxyConfig(text) {
  const config = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z][A-Za-z0-9]*)\s*:\s*(.+?)\s*$/);
    if (!match) {
      continue;
    }
    config[match[1]] = match[2];
  }
  return config;
}

/**
 * Get system proxy settings (macOS only)
 * @returns {Record<string, string>|null}
 */
export function getSystemProxySettings() {
  if (cachedSystemProxySettings !== undefined) {
    return cachedSystemProxySettings;
  }

  cachedSystemProxySettings = null;
  try {
    if (process.platform !== 'darwin') {
      return cachedSystemProxySettings;
    }
    const output = execFileSync('scutil', ['--proxy'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    cachedSystemProxySettings = parseScutilProxyConfig(output);
  } catch {
    cachedSystemProxySettings = null;
  }
  return cachedSystemProxySettings;
}

function bypassProxy(hostname, port, rules) {
  const host = hostname.toLowerCase().replace(/^\[|\]$|\.$/g, '');
  const family = isIP(host);
  if (host === 'localhost' || (family && loopback.check(host, 'ipv' + family))) return true;
  return rules.toLowerCase().split(/[,\s]+/).some(entry => {
    if (!entry) return false;
    if (entry === '*') return true;
    // Unbracketed IPv6 is always an address, never an address:port pair.
    const [, name, required] = entry.match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/) || [null, entry];
    if (required && required !== port) return false;
    if (family) {
      const [, ip, prefix] = name.replace(/^\[|\]$/g, '').match(/^([^/]+)(?:\/(\d+))?$/) || [];
      const version = isIP(ip || '');
      if (!version || Number(prefix) > (version === 4 ? 32 : 128)) return false;
      const range = new BlockList();
      if (prefix === undefined) range.addAddress(ip, 'ipv' + version);
      else range.addSubnet(ip, Number(prefix), 'ipv' + version);
      return range.check(host, 'ipv' + family);
    }
    const suffix = name.replace(/^\*?\.|\.$/g, '');
    return host === suffix || host.endsWith('.' + suffix);
  });
}

/**
 * Resolve proxy URL for a target URL
 * @param {string} targetUrl
 * @returns {string|null}
 */
export function resolveProxyUrl(targetUrl) {
  const target = new URL(String(targetUrl || ''));
  const secure = target.protocol === 'https:' || target.protocol === 'wss:';
  const env = process.env;
  const port = target.port || (secure ? '443' : '80');
  if (bypassProxy(target.hostname, port, env.no_proxy?.trim() || env.NO_PROXY || '')) return null;
  const envProxy =
    (target.protocol === 'wss:' && (env.wss_proxy || env.WSS_PROXY)) ||
    (target.protocol === 'ws:' && (env.ws_proxy || env.WS_PROXY)) ||
    (secure && (env.https_proxy || env.HTTPS_PROXY)) ||
    env.http_proxy || env.HTTP_PROXY || env.all_proxy || env.ALL_PROXY;

  if (envProxy) {
    return envProxy;
  }

  const settings = getSystemProxySettings();
  if (!settings) {
    return null;
  }

  if (secure && String(settings.HTTPSEnable || '') === '1' && settings.HTTPSProxy && settings.HTTPSPort) {
    return `http://${settings.HTTPSProxy}:${settings.HTTPSPort}`;
  }

  if (String(settings.HTTPEnable || '') === '1' && settings.HTTPProxy && settings.HTTPPort) {
    return `http://${settings.HTTPProxy}:${settings.HTTPPort}`;
  }

  return null;
}

/**
 * Create a proxy agent for a target URL
 * @param {string} targetUrl
 * @param {AbortSignal} [signal]
 * @param {{ anonymous?: boolean }} [options]
 * @returns {HttpsProxyAgent|undefined}
 */
export function getProxyAgent(targetUrl, signal, { anonymous = false } = {}) {
  const proxyUrl = resolveProxyUrl(targetUrl);
  if (!proxyUrl) {
    return undefined;
  }

  if (!/^https?:\/\//i.test(proxyUrl)) throw Object.assign(new Error('An HTTP(S) upstream proxy URL is required'), { code: 'INVALID_PROXY' });
  const endpoint = new URL(proxyUrl);
  if (anonymous) {
    // https-proxy-agent otherwise builds Proxy-Authorization from the URL.
    endpoint.username = '';
    endpoint.password = '';
  }
  // CONNECT can stall before ClientRequest has a socket to destroy. Its signal
  // must belong to this tunnel only, not a cached agent shared with other runs.
  return new HttpsProxyAgent(endpoint, {
    ...(endpoint.protocol === 'https:' ? upstreamTls() : {}),
    signal
  });
}

/**
 * Check if a WebSocket close code is valid for sending
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSendableWsCloseCode(value) {
  const code = Number(value);
  if (!Number.isInteger(code)) {
    return false;
  }

  const { MIN_VALID, MAX_NORMAL, MIN_CUSTOM, MAX_CUSTOM, EXCLUDED } = WS_CLOSE_CODE_RANGES;
  return (
    (code >= MIN_VALID && code <= MAX_NORMAL && !EXCLUDED.includes(code)) ||
    (code >= MIN_CUSTOM && code <= MAX_CUSTOM)
  );
}

/**
 * Truncate text to fit within byte limit
 * @param {string} text
 * @param {number} maxBytes
 * @returns {string}
 */
export function truncateUtf8Bytes(text, maxBytes) {
  const value = String(text || '');
  if (!value) {
    return '';
  }

  let out = value;
  while (Buffer.byteLength(out, 'utf8') > maxBytes && out.length > 0) {
    out = out.slice(0, -1);
  }
  return out;
}

/**
 * Normalize WebSocket close payload
 * @param {unknown} code
 * @param {unknown} reason
 * @returns {{ code: number|null, reason: string }}
 */
export function normalizeWsClosePayload(code, reason) {
  if (!isSendableWsCloseCode(code)) {
    return { code: null, reason: '' };
  }

  const normalizedReason = truncateUtf8Bytes(toSafeText(reason), MAX_WS_CLOSE_REASON_BYTES);
  return {
    code: Number(code),
    reason: normalizedReason
  };
}

/**
 * Normalize headers to lowercase keys
 * @param {Record<string, unknown>} headers
 * @returns {Record<string, string>}
 */
export function normalizeHeaders(headers = {}) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const key = String(k || '').toLowerCase();
    if (Array.isArray(v)) {
      out[key] = v.map((x) => String(x)).join('; ');
    } else {
      out[key] = v == null ? '' : String(v);
    }
  }
  return out;
}

/**
 * Redact sensitive headers
 * @param {Record<string, string>} headers
 * @returns {Record<string, string>}
 */
export function redactHeaders(headers = {}) {
  const out = { ...headers };
  for (const key of ['authorization', 'proxy-authorization', 'api-key', 'x-api-key', 'cookie', 'set-cookie']) {
    if (out[key]) {
      out[key] = '[REDACTED]';
    }
  }
  return out;
}

/**
 * Check if content type is text-based
 * @param {string} contentType
 * @returns {boolean}
 */
export function isTextContentType(contentType) {
  const value = String(contentType || '').toLowerCase();
  if (!value) {
    return true;
  }
  return (
    value.includes('json') ||
    value.includes('text/') ||
    value.includes('xml') ||
    value.includes('javascript') ||
    value.includes('x-www-form-urlencoded') ||
    value.includes('graphql')
  );
}

/**
 * Truncate text with indicator
 * @param {string} text
 * @param {number} limit
 * @returns {string}
 */
export function truncateText(text, limit = 8000) {
  const value = String(text || '');
  if (value.length <= limit) {
    return value;
  }
  return `${value.slice(0, limit)}\n...[truncated ${value.length - limit} chars]`;
}

/**
 * Safely parse JSON
 * @param {string} text
 * @returns {{ ok: boolean, value: unknown }}
 */
export function safeJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

/**
 * Safely stringify JSON
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
export function safeJsonStringify(value, fallback = '') {
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

/**
 * Strip hop-by-hop fields. Node handles framing separately on each connection.
 */
export function endToEndHeaders(headers = {}) {
  const hop = new Set([
    'connection', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
    'upgrade', 'keep-alive', 'te', 'trailer', 'transfer-encoding'
  ]);
  for (const token of String(headers.connection || headers.Connection || '').toLowerCase().split(',')) {
    hop.add(token.trim());
  }
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const key = k.toLowerCase();
    if (!hop.has(key)) out[key] = v;
  }
  return out;
}

export function sanitizeForwardHeaders(headers = {}) {
  const out = endToEndHeaders(headers);
  delete out.host;

  // Capture readable bodies by default.
  out['accept-encoding'] = 'identity';
  return out;
}

/**
 * Sanitize headers for SSE bridge requests
 * @param {Record<string, string>} headers
 * @returns {Record<string, string>}
 */
export function sanitizeBridgeHeaders(headers = {}) {
  const out = sanitizeForwardHeaders(headers);

  for (const key of Object.keys(out)) {
    const normalized = String(key || '').toLowerCase();
    if (
      normalized.startsWith('sec-websocket-') ||
      normalized === 'upgrade' ||
      normalized === 'origin'
    ) {
      delete out[key];
    }
  }

  out.accept = 'text/event-stream';
  out['content-type'] = 'application/json';
  out['accept-encoding'] = 'identity';
  return out;
}

/**
 * Normalize URL path slashes
 * @param {string} pathname
 * @returns {string}
 */
export function normalizeSlashes(pathname) {
  return pathname.replace(/\/{2,}/g, '/');
}

/**
 * Check if path is responses bridge path
 * @param {string} pathname
 * @returns {boolean}
 */
export function isResponsesBridgePath(pathname) {
  return pathname === '/v1/responses' || pathname.startsWith('/v1/responses/');
}

/**
 * Check if path is codex responses path
 * @param {string} pathname
 * @returns {boolean}
 */
export function isCodexResponsesPath(pathname) {
  return pathname === '/responses' || pathname.startsWith('/responses/');
}

/**
 * Check if path is OpenAI API path
 * @param {string} pathname
 * @returns {boolean}
 */
export function isOpenAiApiPath(pathname) {
  return (
    pathname === '/models' ||
    pathname.startsWith('/models/') ||
    pathname === '/realtime' ||
    pathname.startsWith('/realtime/') ||
    pathname.startsWith('/v1/')
  );
}

/**
 * Format target endpoint for display
 * @param {string} targetUrl
 * @returns {string}
 */
export function formatTargetEndpoint(targetUrl) {
  try {
    const url = new URL(String(targetUrl || ''));
    const port = url.port || (url.protocol === 'https:' || url.protocol === 'wss:' ? '443' : '80');
    return `${url.hostname}:${port}`;
  } catch {
    return String(targetUrl || 'upstream');
  }
}

/**
 * Normalize command token (remove quotes)
 * @param {string} token
 * @returns {string}
 */
export function normalizeCommandToken(token) {
  const value = String(token || '').trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Check if text might be JSON
 * @param {string} text
 * @param {string} contentType
 * @returns {boolean}
 */
export function maybeJsonText(text, contentType = '') {
  const body = String(text || '').trimStart();
  if (!body) {
    return false;
  }

  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('json') || ct.includes('graphql')) {
    return true;
  }

  return body.startsWith('{') || body.startsWith('[');
}
