import tls from 'node:tls';
import { readFileSync } from 'node:fs';

// Keep Node's roots (including NODE_EXTRA_CA_CERTS), and also trust the same
// managed system / private roots used by the local CLI. Never bypass hostname checks.
let roots, bundleKey;
export function upstreamTls() {
  const key = JSON.stringify([
    process.env.CODEX_CA_CERTIFICATE,
    process.env.SSL_CERT_FILE,
    process.env.NODE_EXTRA_CA_CERTS
  ]);
  if (!roots || key !== bundleKey) {
    const ca = new Set(tls.getCACertificates?.('default') ?? tls.rootCertificates);
    for (const cert of tls.getCACertificates?.('system') ?? []) ca.add(cert);
    for (const file of [
      process.env.CODEX_CA_CERTIFICATE,
      process.env.SSL_CERT_FILE,
      !tls.getCACertificates && process.env.NODE_EXTRA_CA_CERTS
    ]) {
      if (!file) continue;
      try {
        const pem = readFileSync(file, 'utf8');
        if (!pem.includes('-----BEGIN CERTIFICATE-----')) throw new Error();
        ca.add(pem);
      } catch {
        throw Object.assign(new Error('Cannot load configured upstream CA bundle'), { code: 'INVALID_CA_BUNDLE' });
      }
    }
    roots = [...ca];
    bundleKey = key;
  }
  return { ca: roots, rejectUnauthorized: true };
}

export function isCertificateError(code) {
  return /^(?:INVALID_CA_BUNDLE|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT(?:_LOCALLY)?|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|CERT_.*|ERR_TLS_CERT_.*)$/.test(
    code || ''
  );
}
