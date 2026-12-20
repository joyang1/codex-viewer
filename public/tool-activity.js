import { inspectHarnessEvidence } from './harness-evidence.js';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function renderToolActivity(events, runId, { showTrace = true } = {}) {
  const { executions } = inspectHarnessEvidence(events, runId);
  if (!executions.length) return '';
  return `<details class="conversation-tools" data-tool-detail="run:${escape(runId)}" open><summary><span class="tool-ui-label">工具执行</span><span>${executions.length}</span></summary>
    ${executions.map(({ event, item }) => {
      const title = item.command || item.tool || item.name || item.type;
      const state = item.status || (event.type === 'item.completed' ? 'ended' : 'in_progress');
      const label = { completed: '已完成', failed: '失败', in_progress: '执行中', declined: '已拒绝', interrupted: '已中断', ended: '已结束，状态未报告' }[state] || state;
      const output = item.aggregated_output ?? item.result ?? item.error;
      return `<details class="conversation-tool-item" data-tool-detail="${escape(item.id || event.id)}"><summary><span class="tool-ui-status" data-status="${escape(state)}">${escape(label)}</span><code title="${escape(title)}">${escape(String(title).slice(0, 140))}</code></summary>
        <p class="tool-source"><span class="tool-ui-label">原生 CLI 事件</span> · <code>${escape(event.id)}</code>${item.exit_code != null ? ` · exit_code: ${escape(item.exit_code)}` : ''}</p>
        ${output != null ? `<pre class="tool-raw-output" tabindex="0">${escape(typeof output === 'string' ? output : JSON.stringify(output, null, 2))}</pre>` : '<p class="tool-ui-label">此事件未提供输出正文，请查看请求追踪中的模型工具回传。</p>'}
        <details><summary class="tool-ui-label">原始执行项 JSON</summary><pre class="tool-raw-output">${escape(JSON.stringify(item, null, 2))}</pre></details></details>`;
    }).join('')}${showTrace ? `<button type="button" data-open-tool-trace="${escape(runId)}">查看工具回传如何进入上下文</button>` : ''}</details>`;
}
