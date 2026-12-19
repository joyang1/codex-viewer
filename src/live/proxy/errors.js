/**
 * Unified error handling for proxy module
 */

import { isCertificateError } from './trust.js';
import { formatTargetEndpoint } from './utils.js';

/**
 * Custom proxy error class
 */
export class ProxyError extends Error {
  /**
   * @param {string} message
   * @param {string} code
   * @param {Record<string, unknown>} context
   */
  constructor(message, code, context = {}) {
    super(message);
    this.name = 'ProxyError';
    this.code = code;
    this.context = context;
  }
}

/**
 * Summarize proxy error for display
 * @param {Error} error
 * @param {string} targetUrl
 * @returns {{ code: string|null, endpoint: string, summary: string, message: string }}
 */
export function summarizeProxyError(error, targetUrl) {
  const code = String(error?.code || '').toUpperCase();
  const rawMessage = String(error?.message || error || 'unknown upstream error');
  const endpoint = formatTargetEndpoint(targetUrl);

  let summary = rawMessage;
  const permanent = isCertificateError(code) || code === 'INVALID_PROXY' || code === 'ERR_INVALID_URL';
  if (isCertificateError(code)) {
    summary = `Cannot verify TLS for ${endpoint} (${code}). Check the proxy certificate chain or set NODE_EXTRA_CA_CERTS to a trusted CA bundle and restart Viewer.`;
  } else if (code === 'ETIMEDOUT') {
    summary = `Upstream timeout reaching ${endpoint}`;
  } else if (code === 'ENOTFOUND') {
    summary = `DNS lookup failed for ${endpoint}`;
  } else if (code === 'ECONNREFUSED') {
    summary = `Upstream connection refused by ${endpoint}`;
  } else if (code === 'ECONNRESET') {
    summary = `Upstream connection reset by ${endpoint}`;
  } else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    summary = `Upstream network unreachable for ${endpoint}`;
  }

  return {
    code: code || null,
    status: permanent ? 400 : error?.statusCode || (code === 'ETIMEDOUT' ? 504 : 502),
    retryable: !permanent && (!error?.statusCode || error.statusCode >= 500),
    endpoint,
    summary,
    message: rawMessage
  };
}

/**
 * Build proxy error response body
 * @param {{ summary?: string, message?: string, code?: string, endpoint?: string }} detail
 * @param {number} status
 * @returns {Object}
 */
export function buildProxyErrorBody(detail, status = 502) {
  const summary = String(detail?.summary || 'Upstream request failed');
  const rawMessage = String(detail?.message || summary);
  const code = String(detail?.code || 'BAD_GATEWAY');
  const endpoint = detail?.endpoint ? String(detail.endpoint) : null;

  return {
    error: {
      message: summary,
      type: 'proxy_error',
      retryable: detail.retryable ?? status >= 500,
      code,
      param: null
    },
    status,
    message: summary,
    detail: rawMessage,
    endpoint
  };
}
