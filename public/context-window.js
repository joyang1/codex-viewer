import { contextComposition, CONTEXT_CATEGORIES, latestInputRequest, measureContextComposition } from './context-breakdown.js';
import { matchesRequest, requestScope } from './context-chain.js';
import { failedResponse, isSetup } from './context-selection.js';
import { t } from './i18n.js';

const valid = (value) => Number.isFinite(value) && value >= 0;

// Only the model catalog has a nominal window. Native token_count is already effective.
function cachedWindow(local) {
  const size = local?.context_window;
  if (!Number.isSafeInteger(size) || size <= 0) return { limit: null };
  const percent = local.effective_context_window_percent;
  if (!Number.isInteger(percent) || percent <= 0 || percent >= 100) return { limit: size };
  return { limit: Math.floor(size * percent / 100), nominal: size, percent };
}

export function contextWindowState(events, { threadId, runId, model, models = [] } = {}) {
  const native = events.findLast((event) => event.type === 'native.context' && threadId && event.payload?.thread_id === threadId && valid(event.payload?.used_tokens));
  const nativeUsage = () => ({
    used: native.payload.used_tokens, limit: native.payload.context_window, source: 'native',
    model: native.payload.model || model, sourceEventId: native.id, timestamp: native.payload.source_timestamp
  });
  if (native && (runId == null || native.runId == null || native.runId === runId)) return nativeUsage();
  const inScope = requestScope(events, threadId, runId);
  const requests = new Map();
  const owners = new Map();
  let last;
  for (const [index, event] of events.entries()) {
    if (runId == null || event.runId !== runId) continue;
    const p = event.payload;
    const key = p?.transport_request_id || event.request_id || p?.connection_id || event.connection_id;
    if (event.type === 'model.request') {
      requests.set(key, { event, index, inScope: inScope(event) });
      continue;
    }
    if (!event.type?.startsWith('model.')) continue;
    const id = p?.response_id || p?.response?.id;
    const identity = id && JSON.stringify([key, id]);
    const owner = identity && owners.get(identity);
    const request = owner && matchesRequest(owner.event, event) ? owner : requests.get(key);
    if (!request || !matchesRequest(request.event, event)) continue;
    if (identity && request !== owner) owners.set(identity, request);
    if (!request.inScope || event.type !== 'model.response.completed' || isSetup(request.event) || isSetup(event) || failedResponse(event)) continue;
    // A delayed completion from an older exchange must not roll the meter back.
    if (last && request.index < last.index) continue;
    const usage = p?.response?.usage || p?.usage || event.usage;
    const input = usage?.input_tokens ?? usage?.prompt_tokens;
    const output = usage?.output_tokens ?? usage?.completion_tokens;
    const sum = valid(input) && valid(output) ? input + output : null;
    const used = valid(usage?.total_tokens) && (usage.total_tokens || !sum) ? usage.total_tokens : sum;
    if (used == null) continue;
    last = { used, event, index: request.index, model: request.event.payload?.request_body?.model || p?.response?.model };
  }
  if (!last && native && (!model || native.payload.model === model)) return nativeUsage();
  const actualModel = last?.model || model;
  const local = models.find((item) => item.value === actualModel);
  return { used: last?.used ?? null, ...cachedWindow(local), source: last ? 'response' : 'unknown', model: actualModel, sourceEventId: last?.event.id || null, timestamp: last?.event.timestamp || null };
}

export function formatTokenCount(value) {
  if (!valid(value)) return '?';
  if (value >= 1e6) return `${Number((value / 1e6).toFixed(2))}M`;
  if (value >= 1000) return `${Number((value / 1000).toFixed(1))}k`;
  return String(value);
}

export function mountContextWindow(container) {
  const root = document.createElement('details');
  root.id = 'contextWindow';
  root.className = 'context-window';
  root.innerHTML = `<summary data-i18n-aria-label="contextWindow.heading"><span class="context-window-ring" aria-hidden="true"></span><span class="context-window-label" data-i18n="contextWindow.label"></span><span id="contextWindowValue">? / ?</span></summary>
    <section class="context-window-popover" aria-labelledby="contextUsageHeading">
      <header><strong id="contextUsageHeading" class="context-window-heading" data-i18n="contextWindow.heading"></strong><button type="button" class="context-window-close" data-i18n-aria-label="contextUsage.close">×</button></header>
      <div class="context-usage-total"><b id="contextWindowPercent">?</b><span id="contextWindowDetail"></span></div>
      <progress id="contextWindowProgress" max="100" data-i18n-aria-label="contextWindow.progress"></progress>
      <div class="context-window-basis" id="contextWindowBasis"></div>
      <div class="context-usage-caption"><strong id="contextUsageMetric" data-i18n="contextUsage.tokenEstimate"></strong><button type="button" id="contextUsageSwitch" data-i18n="contextUsage.toChars"></button></div>
      <div id="contextUsagePartial" role="status"></div>
      <div class="context-usage-stack" aria-hidden="true">${CONTEXT_CATEGORIES.map(key => `<span data-category="${key}"></span>`).join('')}</div>
      <ul class="context-usage-legend">${CONTEXT_CATEGORIES.map(key => `<li data-category="${key}"><span class="context-usage-dot" aria-hidden="true"></span><span data-i18n="contextUsage.${key}"></span><span class="context-usage-amount"></span><b class="context-usage-share">?</b></li>`).join('')}</ul>
      <p id="contextUsageEmpty" data-i18n="contextUsage.empty"></p>
      <details class="context-usage-method"><summary data-i18n="contextUsage.method"></summary><p data-i18n="contextUsage.explanation"></p><p id="contextUsageExcluded"></p><p id="contextWindowSource"></p><small id="contextUsageRequest"></small></details>
    </section>`;
  container.insertBefore(root, container.querySelector('.send-button'));
  let latest = { source: 'unknown' };
  let observation = { events: [] };
  let cache, worker;
  let sequence = 0;
  let showTokens = true;
  function estimate(segments) {
    try {
      if (!worker) {
        worker = new Worker(new URL('./context-token-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data: { id, counts } }) => {
          if (id !== cache?.id) return;
          cache.tokens = counts;
          renderComposition();
        };
        worker.onerror = () => {
          worker.terminate();
          worker = null;
          if (cache) cache.tokens = null;
          renderComposition();
        };
      }
      worker.postMessage({ id: cache.id, segments });
    } catch {
      cache.tokens = null;
    }
  }
  function renderComposition() {
    if (!root.open) return;
    const { events = [], retained, evidence } = observation;
    const request = evidence ? evidence.trace : latestInputRequest(events, observation);
    // An appended output delta doesn't change this input. Recompute if older
    // evidence was evicted or a new snapshot replaced the request.
    const position = request ? events.lastIndexOf(request) : -1;
    if (!cache || cache.request !== request || cache.position !== position || cache.first !== events[0]) {
      const segments = [];
      const onText = (key, text) => segments.push([key, text]);
      const value = evidence?.trace
        ? measureContextComposition({}, evidence.trace.items, onText)
        : request && contextComposition(events, { ...observation, onText });
      cache = { id: ++sequence, request, position, first: events[0], value };
      if (value?.total) estimate(segments);
    }
    const data = cache.value;
    const tokens = showTokens && cache.tokens !== null;
    const total = tokens ? Object.values(cache.tokens || {}).reduce((sum, count) => sum + count, 0) : data?.total;
    const metric = root.querySelector('#contextUsageMetric');
    metric.dataset.i18n = tokens ? 'contextUsage.tokenEstimate' : 'contextUsage.composition';
    metric.textContent = t(metric.dataset.i18n);
    const toggle = root.querySelector('#contextUsageSwitch');
    toggle.hidden = !data?.total || cache.tokens === null;
    toggle.dataset.i18n = tokens ? 'contextUsage.toChars' : 'contextUsage.toTokens';
    toggle.textContent = t(toggle.dataset.i18n);
    const empty = root.querySelector('#contextUsageEmpty');
    empty.hidden = Boolean(data?.total);
    empty.dataset.i18n = evidence?.loading ? 'trace.loadingRecord' : evidence ? 'trace.' + evidence.reason : 'contextUsage.empty';
    empty.textContent = t(empty.dataset.i18n);
    root.querySelector('.context-usage-legend').hidden = !data?.total;
    root.querySelector('#contextUsagePartial').textContent = [
      evidence?.trace && t('contextUsage.local'),
      retained && t('contextUsage.previous', { count: retained.turn }),
      data?.incomplete && t('contextUsage.partial'),
      data?.total && cache.tokens === null && t('contextUsage.unavailable'),
      data?.total && tokens && !cache.tokens && t('contextUsage.counting')
    ].filter(Boolean).join(' · ');
    for (const key of CONTEXT_CATEGORIES) {
      const value = data?.categories.find(item => item.key === key);
      const row = root.querySelector(`li[data-category="${key}"]`);
      const count = tokens ? cache.tokens?.[key] ?? 0 : value?.characters;
      const percent = total ? count / total * 100 : 0;
      const amount = row.querySelector('.context-usage-amount');
      amount.classList.toggle('context-usage-chars', !tokens);
      amount.classList.toggle('context-usage-tokens', tokens);
      if (total) amount.dataset.count = count;
      else delete amount.dataset.count;
      amount.textContent = !total ? '…' : tokens ? count.toLocaleString() : t('contextUsage.chars', { count: formatTokenCount(count) });
      row.querySelector('.context-usage-share').textContent = total ? `${percent > 0 && percent < 0.1 ? '<0.1' : percent.toFixed(1)}%` : '';
      root.querySelector(`.context-usage-stack [data-category="${key}"]`).style.width = `${percent}%`;
    }
    root.querySelector('#contextUsageExcluded').textContent = data ? t('contextUsage.excluded', data.excluded) : '';
    root.querySelector('#contextUsageRequest').textContent = evidence?.trace ? t('trace.localNote')
      : data ? `${t('contextUsage.request')}: ${data.requestId}` : '';
  }
  function render() {
    const data = latest;
    const known = valid(data.used) && Number.isFinite(data.limit) && data.limit > 0;
    const percent = known ? Math.min(100, data.used / data.limit * 100) : 0;
    root.querySelector('#contextWindowValue').textContent = `${formatTokenCount(data.used)} / ${formatTokenCount(data.limit)}`;
    root.querySelector('#contextWindowPercent').textContent = known ? `${(data.used / data.limit * 100).toFixed(1)}%` : '?';
    root.querySelector('#contextWindowDetail').textContent = `${formatTokenCount(data.used)} / ${formatTokenCount(data.limit)} tokens`;
    const progress = root.querySelector('progress');
    progress.hidden = !known; progress.value = percent;
    root.querySelector('.context-window-ring').style.setProperty('--context-used', `${percent}%`);
    root.querySelector('#contextWindowSource').textContent = t(`contextWindow.${data.source || 'unknown'}`);
    const basis = data.source === 'native' ? t('contextWindow.reported')
      : data.limit ? t('contextWindow.estimated') : t('contextWindow.unavailable');
    const calculation = data.nominal ? `${formatTokenCount(data.nominal)} × ${data.percent}%` : '';
    const label = data.modelLabel || data.model;
    root.querySelector('#contextWindowBasis').textContent = [label, basis, calculation].filter(Boolean).join(' · ');
    root.title = data.timestamp ? `Usage: ${data.timestamp}` : '';
    renderComposition();
  }
  const close = (focus = false) => { root.open = false; if (focus) root.querySelector('summary').focus({ preventScroll: true }); };
  root.querySelector('.context-window-close').addEventListener('click', () => close(true));
  root.querySelector('#contextUsageSwitch').addEventListener('click', () => {
    showTokens = !showTokens;
    renderComposition();
  });
  root.addEventListener('toggle', () => {
    if (root.open) return renderComposition();
    root.querySelector('.context-usage-legend').hidden = true;
    for (const amount of root.querySelectorAll('.context-usage-amount')) delete amount.dataset.count;
  });
  document.addEventListener('pointerdown', event => { if (root.open && !root.contains(event.target)) close(); });
  document.addEventListener('focusin', event => { if (root.open && !root.contains(event.target)) close(); });
  root.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); } });
  document.addEventListener('codex-viewer:localechange', render);
  return { update(data, options = {}) { latest = data; observation = options; render(); } };
}
