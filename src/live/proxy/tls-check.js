import https from 'node:https';
import tls from 'node:tls';
import { readInferenceRoute } from '../inference-route.js';
import { getProxyAgent } from './utils.js';
import { isCertificateError, upstreamTls } from './trust.js';

// Only server-owned origins are eligible. A previous exchange can select
// the built-in API route or WSS proxy, never supply a new destination.
function resolveCheckTarget(proxy, configPath, lastUrl) {
  const { base, issue } = readInferenceRoute(configPath);
  if (issue) return { code: 'INVALID_ROUTE' };
  const own = proxy.baseUrl();
  const previous = lastUrl && new URL(lastUrl);
  const websocket = previous?.protocol === 'wss:';
  if (websocket) previous.protocol = 'https:';
  const api = new URL(proxy.openAiOrigin);
  let target;
  if (base && base !== own && base !== own + '/v1') target = new URL(base);
  else if (base === own) target = new URL(proxy.chatgptOrigin);
  else if (base === own + '/v1' || previous?.origin === api.origin) target = api;
  else target = new URL(proxy.chatgptOrigin);
  if (target.protocol !== 'https:') return { code: 'NO_TLS' };
  const route = new URL(target.origin);
  if (websocket && previous.origin === target.origin) route.protocol = 'wss:';
  return { route };
}

function certificateInfo(cert) {
  if (!cert?.valid_to) return null;
  return {
    issuer: String(cert.issuer?.CN || cert.issuer?.O || '').slice(0, 180),
    valid_from: cert.valid_from,
    valid_to: cert.valid_to
  };
}

// Use the forwarding path's agent, SNI and trust roots. Deliberately never
// end, write or flush the request: only a proxy CONNECT and TLS are allowed.
export function checkUpstreamTls({ proxy, configPath, lastUrl, signal }) {
  const { route, code } = resolveCheckTarget(proxy, configPath, lastUrl);
  if (!route) return Promise.resolve({ state: 'skipped', code });
  return new Promise(resolve => {
    const tunnel = new AbortController();
    const result = { host: route.host, transport: route.protocol === 'wss:' ? 'wss' : 'https' };
    let agent, request, finished = false, stage = 'config';
    const timer = setTimeout(() => finish('ETIMEDOUT'), Math.min(8000, proxy.upstreamTimeoutMs));
    const cancel = () => finish('ABORT_ERR');
    function finish(errorCode, cert) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      request?.destroy();
      tunnel.abort();
      agent?.destroy();
      // Never serialize an exception, a certificate chain, or the proxy URL.
      resolve({
        ...result,
        state: errorCode ? 'failed' : 'ok',
        code: errorCode || null,
        stage: errorCode ? stage : null,
        certificate_error: isCertificateError(errorCode),
        certificate: certificateInfo(cert)
      });
    }
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      // Report what Node loaded at startup, not what a file contains now.
      if (process.env.NODE_EXTRA_CA_CERTS && tls.getCACertificates) {
        result.extra_ca_loaded = tls.getCACertificates('extra').length > 0;
      }
      const trust = upstreamTls();
      agent = getProxyAgent(route.href, tunnel.signal, { anonymous: true });
      result.via = agent ? 'proxy' : 'direct';
      stage = agent ? 'proxy' : 'target';
      request = https.request('https://' + route.host, {
        ...trust, agent: agent || false
      });
      request.once('proxyConnect', ({ statusCode }) => {
        if (statusCode !== 200) finish('PROXY_HTTP_' + statusCode);
        else stage = 'target';
      });
      request.once('error', error => finish(error.code || 'TLS_ERROR', error.cert));
      request.once('socket', socket => {
        socket.once('secureConnect', () => {
          finish(socket.authorized ? null : 'TLS_UNAUTHORIZED', socket.getPeerCertificate());
        });
      });
    } catch (error) {
      finish(error.code || 'TLS_ERROR');
    }
  });
}
