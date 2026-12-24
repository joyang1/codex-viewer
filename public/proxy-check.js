import { t } from './i18n.js';

function hintFor(result) {
  if (result?.extra_ca_loaded === false && (result.certificate_error || result.state === 'ok')) return 'tls.extraMissing';
  switch (result?.code) {
    case 'LOCAL_ONLY': return 'tls.localOnly';
    case 'CHECK_BUSY': return 'tls.busy';
    case 'NO_TLS': return 'tls.http';
    case 'INVALID_PROXY':
    case 'INVALID_ROUTE': return 'tls.route';
    case 'INVALID_CA_BUNDLE': return 'tls.bundle';
    case 'CERT_HAS_EXPIRED':
    case 'CERT_NOT_YET_VALID': return 'tls.expiry';
    case 'ERR_TLS_CERT_ALTNAME_INVALID': return 'tls.hostname';
    case 'PROXY_HTTP_407': return 'tls.auth';
    case 'ETIMEDOUT': return 'tls.timeout';
    default:
      if (result?.certificate_error) return 'tls.ca';
      return result?.state === 'failed' ? 'tls.network' : 'tls.privacy';
  }
}

export function mountProxyCheck(menu) {
  const button = menu.querySelector('#checkProxyTls');
  const details = menu.querySelector('#proxyTlsDetails');
  const indicator = menu.querySelector('#proxyIndicator');
  let proxy, attempt, result;

  function render() {
    const enabled = proxy?.enabled;
    const upstream = proxy?.upstream_state;
    const error = upstream === 'error';
    const status = !enabled ? 'offline' : error ? 'degraded' : result?.state === 'failed' ? 'tlsError'
      : upstream === 'ok' || result?.state === 'ok' ? 'online' : 'local';
    menu.dataset.status = status;
    indicator.dataset.i18n = 'proxy.' + (status === 'local' ? 'online' : status);
    indicator.textContent = t(indicator.dataset.i18n);
    const local = menu.querySelector('#proxyLocalState');
    local.textContent = t(enabled ? 'tls.running' : 'tls.offline');
    local.dataset.state = enabled ? 'ok' : 'idle';
    const request = menu.querySelector('#proxyRequestState');
    request.dataset.state = error ? 'failed' : upstream || 'unknown';
    request.textContent = error ? [t('tls.error'), proxy.upstream_error_code].filter(Boolean).join(' · ')
      : t(upstream === 'ok' ? 'tls.success' : 'tls.unknown');
    const state = menu.querySelector('#proxyTlsState');
    state.dataset.state = attempt ? 'checking' : result?.state || 'idle';
    state.textContent = t('tls.' + state.dataset.state);
    button.disabled = !enabled || Boolean(attempt);
    button.textContent = t(attempt ? 'tls.checking' : result ? 'tls.retry' : 'tls.check');
    menu.querySelector('#proxyTlsHint').textContent = t(hintFor(result));

    const rows = [];
    if (result?.host) {
      rows.push([result.host, result.transport.toUpperCase(), result.via && t('tls.' + result.via)].filter(Boolean).join(' · '));
    }
    if (result?.code) rows.push(result.stage ? t('tls.stage.' + result.stage) + ': ' + result.code : result.code);
    if (result?.extra_ca_loaded) rows.push(t('tls.extraLoaded'));
    const cert = result?.certificate;
    if (cert?.issuer) rows.push(t('tls.issuer') + ': ' + cert.issuer);
    if (cert?.valid_to) rows.push(t('tls.validity') + ': ' + cert.valid_from + ' – ' + cert.valid_to);
    details.textContent = rows.join('\n');
    details.hidden = !rows.length;
  }

  button.addEventListener('click', async () => {
    if (!proxy?.enabled || attempt) return;
    const check = attempt = new AbortController();
    result = null;
    render();
    const timer = setTimeout(() => check.abort(), 10000);
    try {
      const response = await fetch('/api/proxy/tls-check', {
        method: 'POST', headers: { 'X-Codex-Viewer': 'tls-check' },
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: check.signal
      });
      const data = await response.json().catch(() => ({}));
      if (attempt !== check) return;
      result = response.ok && ['ok', 'failed', 'skipped'].includes(data.state) ? data
        : { state: 'failed', code: response.status === 403 ? 'LOCAL_ONLY' : data.code || 'CHECK_FAILED' };
    } catch {
      if (attempt === check) result = { state: 'failed', code: check.signal.aborted ? 'ETIMEDOUT' : 'CHECK_FAILED' };
    } finally {
      clearTimeout(timer);
      if (attempt === check) {
        attempt = null;
        render();
      }
    }
  });

  render();
  document.addEventListener('codex-viewer:localechange', render);
  return next => {
    if (!next?.enabled || next.base_url !== proxy?.base_url) {
      attempt?.abort();
      attempt = null;
      result = null;
    } else if (proxy?.upstream_state !== next.upstream_state && next.upstream_state !== 'unknown') {
      // Don't keep showing an earlier check as the current connection status.
      result = null;
    }
    proxy = next;
    render();
  };
}
