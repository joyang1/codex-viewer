import { cliAnswer } from './conversation-output.js';
import { isSetup } from './context-selection.js';
import { missingCaptureReason } from './conversation-trace.js';
import { splitContextLayers, collectToolDefinitions } from './context-inspector.js';
import { readableContextText } from './context-workbench.js';
import { renderToolActivity } from './tool-activity.js';
import { t } from './i18n.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);

export function generationForRun(events, runId) {
  return events.findLast(e => e.runId === runId && e.type === 'model.request' && e.payload?.request_body && !isSetup(e));
}

// Cache by the actual retained submission, not a reusable run number. Rollout
// data stays separate from the network timeline, statistics and wire exports.
export function createEvidenceReader(refresh) {
  const records = new WeakMap();
  return function evidenceFor(events, runId, load) {
    if (!(runId > 0) || generationForRun(events, runId)) return null;
    const run = events.filter(e => e.runId === runId);
    const starts = run.filter(e => e.type === 'session.request');
    const start = starts[0];
    if (starts.length !== 1 || !(start.payload?.task || ['native-new', 'native-resume'].includes(start.payload?.mode))) return null;
    const ended = run.some(e => ['turn.completed', 'turn.failed', 'session.completed', 'session.failed', 'session.interrupted'].includes(e.type));
    const id = start.payload.submission_id;
    const reason = start.payload.capture_issue || missingCaptureReason(run, run.at(-1));
    if (load && ended && id && !records.has(start)) {
      const state = { loading: true };
      records.set(start, state);
      const params = new URLSearchParams({ run_id: runId, submission_id: id });
      fetch('/api/native-trace?' + params, { cache: 'no-store', headers: { 'X-Codex-Viewer': 'native-trace' } })
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data?.source === 'codex-rollout' && Array.isArray(data.items) && data.items.length) state.trace = data;
        })
        .catch(() => {})
        .finally(() => { state.loading = false; refresh(); });
    }
    const record = records.get(start);
    return { start, run, runId, reason, ended, loading: record?.loading, trace: record?.trace,
      answer: cliAnswer(run, runId) || record?.trace?.answer || '' };
  };
}

function section(label, entries) {
  if (!entries.length) return '';
  return `<details class="cv-local-layer"><summary>${escape(label)} <small>${entries.length}</small></summary>${entries.map(({ source, value }) =>
    `<details><summary>${escape(source)}</summary><pre>${escape(readableContextText(value))}</pre></details>`).join('')}</details>`;
}

function renderRecordedItems(items) {
  const layers = splitContextLayers({}, items, 'response_item');
  const tools = collectToolDefinitions({}, items, 'response_item');
  return section('System / Developer', layers.systemPrompt) +
    section('Skills', layers.skills.map(item => ({ ...item, value: item.text }))) +
    section('Tools', tools.filter(item => !item.isNamespace).map(item => ({ ...item, source: item.name }))) +
    section(t('trace.localItems'), items.map((value, index) => ({
      source: `${index + 1} · ${value.role || value.type}${value.name ? ' · ' + value.name : ''}${value.call_id ? ' · ' + value.call_id : ''}`, value
    })));
}

export function renderRunEvidence(evidence, renderMarkdown = escape) {
  const { start, run, runId, answer, trace, reason, loading } = evidence;
  const task = start.payload.task;
  const network = run.filter(e => e.category === 'network').length;
  return `<section class="cv-local-trace" tabindex="-1">
    <div class="cx-reader-title"><h3>${t(trace ? 'trace.localRecord' : 'trace.cliRecord')}</h3>
      <button type="button" data-trace-target="timeline">${t('trace.events')}</button></div>
    <div class="cx-notice"><strong>${escape(t('trace.' + reason))}</strong>
      <div>${escape(t('trace.' + reason + 'Hint'))}</div>
      <small>run ${runId} · ${t('trace.networkCount')} ${network} · model.request ${run.filter(e => e.type === 'model.request').length}</small>
    </div>
    ${task ? `<div class="cx-document"><h4>user</h4><pre>${escape(task)}</pre></div>` : ''}
    ${renderToolActivity(run, runId, { showTrace: false })}
    ${answer ? `<div class="cx-document"><h4>assistant</h4><div class="conversation-bubble-text">${renderMarkdown(answer)}</div></div>` : ''}
    ${loading ? `<p role="status">${t('trace.loadingRecord')}</p>` : ''}
    ${trace ? `<p class="cx-scope-note">${t('trace.localNote')}</p>${renderRecordedItems(trace.items)}`
      : evidence.ended && !loading ? `<p class="cx-scope-note">${t('trace.noRecord')}</p>` : ''}
  </section>`;
}
