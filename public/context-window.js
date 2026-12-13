import { contextComposition, CONTEXT_CATEGORIES } from './context-breakdown.js';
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
  if (native) {
    const data = native.payload;
    return { used: data.used_tokens, limit: data.context_window, source: 'native', model: data.model || model, sourceEventId: native.id, timestamp: data.source_timestamp };
  }
  const requests = new Map();
  const candidates = [];
  for (const event of events) {
    if (runId == null || event.runId !== runId) continue;
    const key = event.payload?.transport_request_id || 'unknown';
    if (event.type === 'model.request') {
      const native = event.payload?.request_body?.client_metadata?.thread_id;
      if (threadId && native && native !== threadId) requests.delete(key);
      else requests.set(key, event);
    }
    if (event.type !== 'model.response.completed') continue;
    const request = requests.get(key);
    if (!request || request.payload?.request_body?.generate === false || request.payload?.request_phase === 'setup') continue;
    const usage = event.payload?.response?.usage || event.payload?.usage || event.usage;
    const used = valid(usage?.total_tokens) ? usage.total_tokens
      : valid(usage?.input_tokens) && valid(usage?.output_tokens) ? usage.input_tokens + usage.output_tokens : null;
    if (used == null) continue;
    candidates.push({ used, event, model: request.payload?.request_body?.model || event.payload?.response?.model });
  }
  const last = candidates.at(-1);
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
      <div class="context-usage-caption"><span data-i18n="contextUsage.composition"></span><span id="contextUsagePartial"></span></div>
      <div class="context-usage-stack" aria-hidden="true">${CONTEXT_CATEGORIES.map(key => `<span data-category="${key}"></span>`).join('')}</div>
      <ul class="context-usage-legend">${CONTEXT_CATEGORIES.map(key => `<li data-category="${key}"><span class="context-usage-dot" aria-hidden="true"></span><span data-i18n="contextUsage.${key}"></span><span class="context-usage-chars"></span><b class="context-usage-share">?</b></li>`).join('')}</ul>
      <p id="contextUsageEmpty" data-i18n="contextUsage.empty"></p>
      <details class="context-usage-method"><summary data-i18n="contextUsage.method"></summary><p data-i18n="contextUsage.explanation"></p><p id="contextUsageExcluded"></p><p id="contextWindowSource"></p><small id="contextUsageRequest"></small></details>
    </section>`;
  container.insertBefore(root, container.querySelector('.send-button'));
  let latest = { source: 'unknown' };
  let observation = { events: [] };
  let cache;
  function renderComposition() {
    if (!root.open && !cache) return;
    const { events = [], threadId, runId } = observation;
    if (!cache || cache.events !== events || cache.length !== events.length || cache.last !== events.at(-1) || cache.threadId !== threadId || cache.runId !== runId) {
      cache = { events, length: events.length, last: events.at(-1), threadId, runId, value: contextComposition(events, { threadId, runId }) };
    }
    const data = cache.value;
    root.querySelector('#contextUsageEmpty').hidden = Boolean(data?.total);
    root.querySelector('#contextUsagePartial').textContent = data?.incomplete ? t('contextUsage.partial') : '';
    for (const key of CONTEXT_CATEGORIES) {
      const value = data?.categories.find(item => item.key === key);
      const row = root.querySelector(`li[data-category="${key}"]`);
      row.querySelector('.context-usage-chars').textContent = data ? t('contextUsage.chars', { count: formatTokenCount(value.characters) }) : '';
      row.querySelector('.context-usage-share').textContent = data?.total ? `${value.percent > 0 && value.percent < 0.1 ? '<0.1' : value.percent.toFixed(1)}%` : '?';
      root.querySelector(`.context-usage-stack [data-category="${key}"]`).style.width = `${value?.percent || 0}%`;
    }
    root.querySelector('#contextUsageExcluded').textContent = data ? t('contextUsage.excluded', data.excluded) : '';
    root.querySelector('#contextUsageRequest').textContent = data ? `${t('contextUsage.request')}: ${data.requestId}` : '';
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
  root.addEventListener('toggle', renderComposition);
  document.addEventListener('pointerdown', event => { if (root.open && !root.contains(event.target)) close(); });
  document.addEventListener('focusin', event => { if (root.open && !root.contains(event.target)) close(); });
  root.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); } });
  document.addEventListener('codex-viewer:localechange', render);
  return { update(data, options = {}) { latest = data; observation = options; render(); } };
}
