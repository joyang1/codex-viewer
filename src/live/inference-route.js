import { readFileSync } from 'node:fs';
import { parse } from 'smol-toml';
import { injectCodexBaseUrl } from './proxy/target-resolver.js';

// Resolve the trusted CLI config at launch, not an old copy from the model
// picker. Never accept a destination from the browser or a request header.
export function readInferenceRoute(file) {
  let config;
  try {
    config = parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return error.code === 'ENOENT' ? {} : { issue: 'config' };
  }
  const profile = config.profile && config.profiles?.[config.profile];
  const provider = profile?.model_provider ?? config.model_provider ?? 'openai';
  let base = profile?.openai_base_url ?? config.openai_base_url;
  let key = 'openai_base_url';
  if (provider !== 'openai') {
    if (!/^[a-zA-Z0-9_-]+$/.test(provider)) return { issue: 'provider' };
    base = config.model_providers?.[provider]?.base_url;
    if (!base) return { issue: 'provider' };
    key = 'model_providers.' + provider + '.base_url';
  }
  if (base == null) return {};
  try {
    const url = new URL(base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
        /[?#\\]/.test(base)) return { issue: 'provider' };
    return { base: url.href.replace(/\/+$/, ''), key };
  } catch {
    return { issue: 'provider' };
  }
}

export function routeCodexCommand(command, { proxy, enabled, configPath, codexBin, runId }) {
  if (!enabled) return { command, issue: 'offline' };
  const { base, key = 'openai_base_url', issue } = readInferenceRoute(configPath);
  if (issue) return { command, issue };
  const own = proxy.baseUrl();
  // A CLI already targeting this listener needs a run tag, not a second hop.
  const local = base === own || base === own + '/v1'
    ? proxy.providerBase(runId) + base.slice(own.length)
    : proxy.providerBase(runId, base);
  const injected = injectCodexBaseUrl(command, local, { codexBin, inferenceOnly: true, key });
  if (injected === command) return { command, issue: 'command' };
  return { command: injected, injected: { [key]: local }, route: base ? 'configured' : 'default' };
}
