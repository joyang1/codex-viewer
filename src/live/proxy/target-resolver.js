/**
 * Proxy target resolution utilities
 */

import { URL } from 'node:url';
import { normalizeSlashes, isCodexResponsesPath, isOpenAiApiPath, isResponsesBridgePath } from './utils.js';
import { DEFAULT_OPENAI_ORIGIN, DEFAULT_CHATGPT_ORIGIN } from './constants.js';

/**
 * Resolve proxy target from request URL
 * @param {string} rawUrl
 * @param {{ openAiOrigin?: string, chatgptOrigin?: string }} options
 * @returns {{ origin: string, path: string, url: string }}
 */
export function resolveProxyTarget(
  rawUrl,
  {
    openAiOrigin = DEFAULT_OPENAI_ORIGIN,
    chatgptOrigin = DEFAULT_CHATGPT_ORIGIN,
    headers = {}
  } = {}
) {
  const url = new URL(String(rawUrl || '/'), 'http://localhost');
  const tagged = url.pathname.match(/^\/_cv\/(\d+|app)(?=\/|$)/);
  const pathname = normalizeSlashes(url.pathname.slice(tagged?.[0].length || 0) || '/');
  let origin = String(chatgptOrigin || DEFAULT_CHATGPT_ORIGIN).replace(/\/$/, '');
  let mappedPath = pathname;

  const models = pathname === '/models' || pathname === '/models/';
  const catalog = models && (tagged || url.searchParams.has('client_version') || headers['chatgpt-account-id']);
  // Codex web.run posts alpha/search relative to the same provider as responses.
  const search = pathname === '/alpha/search' || pathname === '/alpha/search/';
  const providerPath = isCodexResponsesPath(pathname) || search;
  if ((providerPath || models) && /^Bearer sk-/i.test(headers.authorization || '')) {
    origin = String(openAiOrigin).replace(/\/$/, '');
    mappedPath = '/v1' + pathname;
  } else if (providerPath || catalog || pathname === '/compact' || pathname === '/compact/') {
    mappedPath = `/backend-api/codex${pathname}`;
  } else if (isOpenAiApiPath(pathname)) {
    origin = String(openAiOrigin || DEFAULT_OPENAI_ORIGIN).replace(/\/$/, '');
    mappedPath = pathname.startsWith('/v1/') ? pathname : `/v1${pathname}`;
  } else if (!pathname.startsWith('/backend-api/')) {
    mappedPath = `/backend-api${pathname.startsWith('/') ? '' : '/'}${pathname}`;
  }

  return {
    ...(tagged?.[1] === 'app' ? { appServer: true } : tagged ? { runId: Number(tagged[1]) } : {}),
    origin,
    path: `${mappedPath}${url.search || ''}`,
    url: `${origin}${mappedPath}${url.search || ''}`
  };
}

/**
 * Map proxy path (simplified version)
 * @param {string} rawUrl
 * @returns {string}
 */
export function mapProxyPath(rawUrl) {
  return resolveProxyTarget(rawUrl).path;
}

/**
 * Get WebSocket base URL from HTTP origin
 * @param {string} origin
 * @returns {string}
 */
export function getWsBaseUrl(origin) {
  return origin.replace(/^https:\/\//, 'wss://').replace(/^http:\/\//, 'ws://');
}

/**
 * Normalize command token (remove quotes)
 * @param {string} token
 * @returns {string}
 */
function normalizeCommandToken(token) {
  const value = String(token || '').trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Inject codex base URL into command
 * @param {string} command
 * @param {string} baseUrl
 * @returns {string}
 */
export function injectCodexBaseUrl(command, baseUrl, { inferenceOnly = false, codexBin = 'codex', key = 'openai_base_url' } = {}) {
  const source = String(command || '');
  const trimmed = source.trim();
  if (!trimmed || !baseUrl) {
    return source;
  }

  // Match first token (quoted string or single word) and the rest
  // Pattern: (double-quoted-string | single-quoted-string | word) (rest)
  const doubleQuoted = '"(?:[^"\\\\]|\\\\.)*"';
  const singleQuoted = "'(?:[^'\\\\]|\\\\.)*'";
  const word = '\\S+';
  const pattern = new RegExp(`^(${doubleQuoted}|${singleQuoted}|${word})([\\s\\S]*)$`);

  const match = trimmed.match(pattern);
  if (!match) {
    return source;
  }

  const firstToken = match[1];
  const rest = String(match[2] || '');
  const executable = normalizeCommandToken(firstToken);
  const normalized = executable.split(/[\\/]/).pop();

  if (executable !== codexBin && !/^codex(?:\.exe|\.cmd)?$/i.test(normalized)) {
    return source;
  }

  const configs = [];
  // Only CLI options count: mentioning a config key in a prompt must not bypass capture.
  const tokens = (rest.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || []).map(normalizeCommandToken);
  const hasConfig = (key) => tokens.some((token, index) =>
    ((token === '-c' || token === '--config') && tokens[index + 1]?.startsWith(`${key}=`)) || token.startsWith(`--config=${key}=`));
  if (!hasConfig(key) && !hasConfig('openai_base_url')) {
    configs.push(`-c ${key}='"${baseUrl}"'`);
  }
  if (!inferenceOnly && !hasConfig('chatgpt_base_url')) {
    configs.push(`-c chatgpt_base_url='"${baseUrl}"'`);
  }
  if (configs.length === 0) {
    return source;
  }

  return `${firstToken} ${configs.join(' ')}${rest}`;
}
