import { buildContextExport, formatContextJson } from './context-export.js';
import { renderJsonTree } from './json-tree.js';
import { requestTransportMode } from './harness-evidence.js';
import { declarationNodes, directoryEntries } from './context-declarations.js';
import { instructionLayers } from './context-instructions.js';
import { getLocale } from './i18n.js';

// Called only for app-authored chrome, never captured content.
const ui = (zh, en) => getLocale() === 'en' ? en : zh;

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const json = (value) => JSON.stringify(value, null, 2) ?? '';
const size = (value) => (JSON.stringify(value) ?? '').length;
const number = (value) => new Intl.NumberFormat(getLocale()).format(value);

export function readableContextText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(readableContextText).filter(Boolean).join('\n\n');
  if (!value || typeof value !== 'object') return String(value ?? '');
  if (value.type === 'reasoning') {
    const summary = Array.isArray(value.summary) && value.summary
      .filter(item => item?.type === 'summary_text' && typeof item.text === 'string')
      .map(item => item.text).join('\n\n');
    return summary || (value.encrypted_content
      ? ui('加密推理项 · 未提供公开摘要', 'Encrypted reasoning · no public summary')
      : ui('未提供公开摘要', 'No public summary'));
  }
  if (['compaction', 'compaction_summary', 'context_compaction', 'compaction_trigger', 'configuration_update'].includes(value.type)) return ui(`[${value.type}：保留原始协议项，不解读加密内容或推断服务端状态]`, `[${value.type}: Original protocol item preserved; encrypted content and server state are not interpreted]`);
  if (typeof value.text === 'string') return value.text;
  if (value.content != null) return readableContextText(value.content);
  if (value.output != null) return readableContextText(value.output);
  if (value.arguments != null) return typeof value.arguments === 'string' ? value.arguments : json(value.arguments);
  if (value.type === 'custom_tool_call') return readableContextText(value.input);
  if (/image|audio|file/.test(value.type || '')) return ui(`[${value.type}：请查看原始字段]`, `[${value.type}: See raw fields]`);
  return json(value);
}

function contentTitle(value, fallback) {
  const text = readableContextText(value).trim();
  const tag = /^<([a-z_]+)(?:\s[^>]*)?>/i.exec(text);
  if (tag) return tag[1];
  const heading = /^#{1,6}\s+([^\n]+)/.exec(text);
  return heading ? heading[1].slice(0, 64) : fallback;
}

export function buildContextNodes(context) {
  const nodes = [{ id: 'overview', group: 'all', title: ui('上下文总览', 'Context overview') }, { id: 'harness', group: 'harness', title: ui('Harness / 工具执行链路', 'Harness / tool execution') }];
  const removed = new Set();
  const byInput = new Map();
  for (const [index, entry] of context.systemPrompt.entries()) {
    const blocks = entry.value?.content;
    const multiple = Array.isArray(blocks) && blocks.length > 1;
    const id = `system:${index}`;
    if (multiple) nodes.push({ ...entry, id, group: 'source', title: ui('完整指令消息', 'Full instruction message') });
    const parts = (multiple ? blocks : [entry.value]).flatMap((value, child) => {
      const layers = instructionLayers(readableContextText(value), removed);
      const fallback = multiple ? ui(`内容块 ${child + 1}`, `Content block ${child + 1}`)
        : entry.role === 'instructions' ? ui('基础指令', 'Base instructions') : ui(`${entry.role} 指令`, `${entry.role} instructions`);
      const partId = multiple ? `${id}:${child}` : id;
      const source = multiple ? `${entry.source}.content[${child}]` : entry.source;
      if (!layers.length) return { ...entry, value, id: partId, source, group: 'system', title: contentTitle(value, fallback) };
      return layers.map((layer, section) => ({
        ...entry, value, source, ...layer,
        ...(layers.length > 1 ? { id: `${partId}:section:${section}`, rawValue: value } : { id: partId })
      }));
    });
    nodes.push(...parts);
    if (entry.role !== 'instructions') byInput.set(entry.value, parts);
  }
  nodes.push(...declarationNodes(context, (text, index) =>
    contentTitle(text, ui(`技能区段 ${index + 1}`, `Skill section ${index + 1}`))));
  context.toolIO.forEach((entry, index) => nodes.push({ id: `io:${index}`, group: 'io', title: `${entry.value.name || entry.value.type || entry.value.role}${entry.value.call_id ? ` · ${entry.value.call_id}` : ''}`, ...entry }));
  context.input.forEach((value, index) => {
    const role = value?.role || value?.type || 'text';
    const parts = byInput.get(value) || [];
    const label = value?.type === 'additional_tools' ? ui('工具定义注入', 'Tool definition injection')
      : parts.length ? parts.map(part => part.title).join(' / ') : contentTitle(value, value?.name || role);
    for (const part of parts) part.inputIndex = index;
    nodes.push({ id: `input:${index}`, group: 'input', title: label, role, parts, ...context.origins[index], value, index,
      unchanged: context.scope !== 'linked' && Boolean(context.previous) && index < context.commonPrefix });
  });
  context.chain.current.output.forEach((value, index) => nodes.push({ id: `output:${index}`, group: 'output', title: value?.name || value?.type || 'output', source: context.chain.current.outputSources[index]?.source, value }));
  context.changes.forEach((value, index) => nodes.push({ id: `change:${index}`, group: 'changes', title: value.key, source: value.key, value }));
  contextGroups().forEach(([id, title]) => nodes.push({ id: `group:${id}`, group: 'directory', title, targetGroup: id }));
  nodes.push({ id: 'json', group: 'json', title: context.scope === 'linked' ? ui('当前上下文 JSON', 'Current context JSON') : ui('原始请求 JSON', 'Raw request JSON') });
  nodes.push({ id: 'history', group: 'history', title: ui('会话请求历史', 'Session request history') });
  nodes.push({ id: 'parameters', group: 'parameters', title: ui('模型与运行参数', 'Model parameters'), source: 'request', value: context.parameters });
  return nodes;
}

const contextGroups = () => [
  ['system', 'System Prompt', ui('基础指令与其他开发者指令', 'Base and other developer instructions')],
  ['skills', 'Skills', ui('相同声明合并，保留所有来源', 'Identical declarations grouped by content')],
  ['permissions', ui('权限策略', 'Permissions'), ui('Permissions · 沙箱、网络和审批', 'Sandbox, network and approvals')],
  ['agents', 'Agent Harness', ui('角色与协作模式', 'Roles and collaboration modes')],
  ['registry', ui('工具注册表', 'Tool Registry'), ui('Tool Registry · 按输入顺序', 'Namespace changes in input order')],
  ['tools', 'Tools', ui('按命名空间和定义区分，不含调用记录', 'Distinct definitions by namespace, not executions')],
  ['io', ui('工具调用 / 回传', 'Tool calls / results'), ui('本次输入中的执行记录', 'Execution records in this input')],
  ['input', ui('输入序列', 'Input sequence'), ui('按请求中的原始顺序', 'Original request order')],
  ['output', ui('模型输出', 'Model output'), ui('本次调用的完整输出项', 'Captured output items for this call')],
  ['changes', ui('本轮变化', 'Changes'), ui('与上一捕获请求比较', 'Compared with the previous captured request')]
];

function registryMarker(action) {
  const path = {
    initial: 'M5 5h10M5 10h10M5 15h10',
    add: 'M10 4v12M4 10h12',
    remove: 'M4 10h12',
    restore: 'M4 4v5h5M4 9a6 6 0 1 1 1 5',
    notice: 'M10 9v6M10 5v.5'
  }[action];
  return `<i class="cx-registry-mark" data-action="${action}" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="${path}"/></svg></i>`;
}

function nodeButton(node, selected) {
  const labels = [];
  if (node.group === 'input') labels.push(String(node.index + 1).padStart(2, '0'));
  if (node.isNamespace) labels.push('NS');
  if (node.variant) labels.push(node.variant);
  if (node.locations?.length > 1) labels.push('×' + node.locations.length);
  return `<button type="button" class="cx-node" data-context-node="${escape(node.id)}" aria-pressed="${node.id === selected}">${node.action ? registryMarker(node.action) : ''}<span>${escape(node.title)}</span><small>${labels.join(' · ')}</small></button>`;
}

function originalDeclarations(children, group, selectedId) {
  const parents = children.filter(node => node.container);
  if (!parents.length) return '';
  const title = group === 'tools' ? ui('命名空间原文', 'Raw namespaces') : ui('技能区段原文', 'Raw skill sections');
  const open = parents.some(node => node.id === selectedId);
  return `<details class="cx-originals" ${open ? 'open' : ''}><summary>${title} · ${parents.length}</summary>${parents.map(node => nodeButton(node, selectedId)).join('')}</details>`;
}

function declarationSources(context, node) {
  if (!(node.locations?.length > 1)) return '';
  const requests = new Map(context.requests.map((entry, i) => [entry.id, i + 1]));
  const rows = node.locations.map(location => {
    const id = location.requestId || context.event.id;
    const range = location.start == null ? '' : ` [${location.start}, ${location.end})`;
    return `<li><button type="button" data-context-request="${escape(id)}">${ui('来源请求', 'Source request')} ${requests.get(id) ?? '?'}</button><code>${escape(location.source + range)}</code></li>`;
  });
  return `<details class="cx-sources"><summary>${ui(`出现 ${rows.length} 次，查看全部来源`, `View all ${rows.length} occurrences`)}</summary><ol>${rows.join('')}</ol></details>`;
}

function directoryPreview(entry) {
  if (entry.catalog) return entry.value.replace(/^[-*]\s+[\w:./-]+:\s+/, '');
  if (entry.group === 'tools') return readableContextText(entry.value?.function?.description || entry.value?.description || entry.value?.type);
  return readableContextText(entry.value).replace(/\s+/g, ' ').slice(0, 180);
}

function schemaTable(schema) {
  const properties = schema?.properties;
  if (!properties || typeof properties !== 'object') return '';
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const rows = Object.entries(properties).map(([key, value]) => {
    const type = Array.isArray(value?.type) ? value.type.join(' | ') : value?.type || (value?.anyOf || value?.oneOf ? 'union' : '—');
    return `<tr><td><code>${escape(key)}</code>${required.has(key) ? `<small>${ui('必填', 'Required')}</small>` : ''}</td><td>${escape(type)}</td><td>${escape(readableContextText(value?.description))}${value?.enum ? `<code>${escape(json(value.enum))}</code>` : ''}</td></tr>`;
  });
  return `<div class="cx-table-wrap"><table class="cx-schema"><thead><tr><th>${ui('参数', 'Parameter')}</th><th>${ui('类型', 'Type')}</th><th>${ui('说明', 'Description')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function textDocument(text) {
  // Keep text literal: captured instructions must never become executable HTML.
  return `<div class="cx-document">${text.split(/(^#{1,6}\s+[^\n]+$)/m).map((part) => /^#{1,6}\s/.test(part) ? `<h4>${escape(part.replace(/^#{1,6}\s+/, ''))}</h4>` : `<pre>${escape(part)}</pre>`).join('')}</div>`;
}

export function capturedImages(value, source = 'input') {
  const images = [];
  function visit(value, location) {
    if (Array.isArray(value)) { value.forEach((item, index) => visit(item, `${location}[${index}]`)); return; }
    if (!value || typeof value !== 'object') return;
    if (value.type === 'input_image' || value.type === 'image_url') {
      const url = typeof value.image_url === 'string' ? value.image_url : value.image_url?.url;
      images.push({ source: location, url: /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/.test(url || '') ? url : null });
    }
    for (const key of ['content', 'output']) if (value[key] != null) visit(value[key], `${location}.${key}`);
  }
  visit(value, source);
  return images;
}

function renderCapturedImages(value, source) {
  return capturedImages(value, source).map((image) => `<figure class="cx-captured-image"><figcaption>${ui('捕获的图片内容', 'Captured image')} · <code>${escape(image.source)}</code></figcaption>${image.url ? `<img src="${escape(image.url)}" loading="lazy" alt="${ui('模型输入中的图片', 'Image in model input')}" />` : `<p>${ui('未保留可内联预览的图片；不会自动请求外部 URL。', 'No inline preview available. External URLs are never fetched automatically.')}</p>`}</figure>`).join('');
}

// Translate only known viewer diagnostics. IDs and the audit/export records stay literal.
const lineageMessages = new Map([
  ['链路中存在截断请求', 'A request in the chain was truncated'],
  ['存在未展开的服务端会话或输入项引用，不能确认完整上下文', 'Server conversation or input references remain unresolved'],
  ['前序响应不完整或未成功完成，停止关联', 'The previous response was incomplete or unsuccessful; linking stopped'],
  ['后续请求开始前未捕获终止响应', 'No terminal response was captured before the next request'],
  ['同一传输存在未结束请求，响应归属可能不完整', 'Overlapping requests make response attribution uncertain'],
  ['响应解码失败，无法确认续接输入', 'Response decoding failed; continuation input is unverified'],
  ['响应捕获已截断，无法确认续接输入', 'Response capture was truncated; continuation input is unverified'],
  ['重复 response_id，引用关系不确定', 'Duplicate response_id; reference is ambiguous'],
  ['同一输出项 ID 对应不同内容', 'Conflicting content for the same output item ID'],
  ['最终响应含重复的输出项 ID', 'Duplicate output item ID in the final response'],
  ['流式输出项 ID 与最终响应不一致', 'Streamed output item IDs disagree with the final response'],
  ['同一传输的响应 ID 不一致，无法确认响应归属', 'Conflicting response IDs on the same transport'],
  ['流式完成项缺失；最终响应仅供审计，不能作为已验证的原生续接输入', 'Missing streamed items; the final response is audit evidence only, not verified continuation input'],
  ['前序响应没有保留输出项，历史可能不完整', 'Previous output items were not retained; history may be incomplete']
]);

function lineageMessage(issue) {
  if (getLocale() !== 'en') return issue;
  const missing = '未找到可安全关联的前序响应：';
  if (issue.startsWith(missing)) return 'No safely linked previous response: ' + issue.slice(missing.length);
  return lineageMessages.get(issue) ?? issue;
}

function requestTarget(context, id, action = 'request') {
  return context.requestMetrics.has(id)
    ? `data-context-${action}="${escape(id)}"`
    : `disabled title="${ui('请求体不可用', 'Request body unavailable')}"`;
}

function renderCoverage(context) {
  const count = context.sentInput.length;
  const images = capturedImages(context.sentInput).length;
  const setup = context.body.generate === false;
  const sequence = context.sequence;
  const metrics = context.requestMetrics.get(context.event.id);
  const heading = setup ? ui('连接预热，不计入生成请求', 'Connection prewarm, not a generation request')
    : context.scope === 'sent' ? ui(`原始发送输入 · ${count} 项`, `Wire input · ${count} items`)
      : ui(`${context.chain.issues.length ? '已捕获输入' : '上下文输入'} · ${context.input.length} 项 · ${number(metrics.context_input_characters)} 字符`, `${context.chain.issues.length ? 'Captured input' : 'Context input'} · ${context.input.length} items · ${number(metrics.context_input_characters)} chars`);
  return `<section class="cx-coverage" data-incomplete="${context.chain.issues.length > 0}"><strong>${heading}</strong>
    ${sequence.laterGenerations ? `<div class="cx-selection-warning" role="status">${ui(`正在查看较早的请求，之后还有 ${sequence.laterGenerations} 次生成请求。这里不包含后续工具结果。`, `Viewing an earlier request; ${sequence.laterGenerations} later generation requests exist. Later tool results are not included here.`)} <button type="button" ${requestTarget(context, sequence.latest.requestId, 'latest')}>${ui('查看最新上下文', 'View latest context')}</button></div>` : ''}
    <p class="cx-size-comparison">${ui(`本次发送 ${count} 项 · ${number(metrics.wire_request_characters)} 字符`, `Sent ${count} items · ${number(metrics.wire_request_characters)} chars`)} · ${context.body.previous_response_id ? ui('引用续接', 'Referenced continuation') : ui('无续接引用', 'No continuation reference')}${images ? ` · ${images} ${ui('张图片', 'images')}` : ''}</p>
    ${context.scope === 'sent' ? `<p>${ui('这是发送包，不是全部历史。', 'This wire packet is not the full history.')} <button type="button" data-context-scope="linked">${ui('查看会话上下文', 'View session context')}</button></p>` : ''}
    ${context.chain.issues.length ? `<p class="cx-coverage-missing">${ui('链路不完整：', 'Incomplete lineage: ')}${escape(context.chain.issues.map(lineageMessage).join(' · '))}</p>` : ''}
    <details class="cx-identity"><summary>${ui('统计口径与原生来源', 'Measurement and provenance')}</summary>
    <p>${ui('展开的 input 包含已关联历史与本次增量，不含当前响应和后续调用。发送量为解码后 JSON.stringify(body) 的紧凑 JSON UTF-16 字符数，包含本次参数和图片编码，不是实际传输字节；较小不代表历史丢失。instructions / tools 单独展示；字符数不是 token 数。', 'Expanded input includes linked history and this delta, never the current response or later calls. Sent size counts UTF-16 characters in the decoded, compact JSON.stringify(body), including current parameters and encoded images, not actual transmitted bytes; smaller does not mean lost history. instructions / tools are shown separately. Characters are not tokens.')}</p>
    <small>${ui(`网络请求 ${sequence.selected.wireIndex} / ${sequence.total}；共 ${sequence.generation} 次生成请求 + ${sequence.prewarm} 次预热`, `Wire request ${sequence.selected.wireIndex} / ${sequence.total}; ${sequence.generation} generation requests + ${sequence.prewarm} prewarm requests`)} · viewer run ${escape(context.event.runId)}</small>
    <code>thread: ${escape(context.nativeThreadId || 'unknown')}<br>turn: ${escape(sequence.selected.turnId || 'unknown')}<br>request: ${escape(context.event.id)}</code></details>
    ${context.body.previous_response_id ? `<details class="cx-reference"><summary>${ui('引用服务端上下文', 'Server-side context reference')} · ${context.referencedResponse ? ui('已匹配捕获响应', 'Matched captured response') : ui('未捕获对应响应', 'Corresponding response not captured')}</summary><code>${escape(context.body.previous_response_id)}</code><p>${ui('已捕获的历史可在“关联上下文”查看，未捕获的服务端状态不会被推测补齐。', 'Captured history is available in Linked context. Uncaptured server state is never inferred or filled in.')}</p></details>` : ''}
  </section>`;
}

function renderHarnessEvidence(context) {
  const evidence = context.harness;
  const reference = 'https://github.com/openai/codex/blob/rust-v0.169.1/codex-rs';
  return `<section class="cx-harness-evidence"><div class="cx-reader-title"><h3>${ui('原生会话与 Agent 循环', 'Native session and agent loop')}</h3><span>viewer run ${escape(context.event.runId)}</span></div>
    <p class="cx-scope-note">${ui('Thread 保存会话，Turn 处理一次用户输入；一个 Turn 可以包含多次模型请求和工具执行。模型 response.completed 不等于 turn.completed。', 'Thread holds the session; Turn handles one user input and may include multiple model requests and tool executions. Model response.completed is not turn.completed.')}</p>
    <ol class="cx-harness-stages" aria-label="${ui('Codex 概念流程，不代表本次均已执行', 'Conceptual Codex flow, not evidence that every stage ran')}"><li>${ui('用户输入 / 原生历史', 'User input / native history')}</li><li><button type="button" data-context-group="system">${ui('指令与上下文装配', 'Instructions and context assembly')}</button></li><li>${ui('模型请求', 'Model request')}</li><li>${ui('工具执行与回传', 'Tool execution and results')}</li><li>${ui('继续请求或结束 Turn', 'Continue requests or end Turn')}</li></ol>
    <div class="cx-section-title"><h4>${ui('已捕获的 CLI 证据', 'Captured CLI evidence')}</h4><span>${ui('不与网络请求强行一一配对', 'Not forced into one-to-one matches with wire requests')}</span></div>
    <dl class="cx-native-facts"><div><dt>${ui('thread.started 的 ID', 'thread.started ID')}</dt><dd>${evidence.threadIds.length ? evidence.threadIds.map((id) => `<code>${escape(id)}</code>`).join('<br>') : ui('未捕获，不能用 run ID 代替', 'Not captured; run ID is not a substitute')}</dd></div><div><dt>${ui('同一 ID 出现于', 'Same ID appears in')}</dt><dd>${evidence.relatedRuns.length ? evidence.relatedRuns.map((id) => `run ${escape(id)}`).join(' · ') : ui('未知', 'Unknown')}<small>${ui('只关联标识，不据此拼接模型上下文', 'IDs are linked only; model context is not assembled from them')}</small></dd></div></dl>
    <div class="cx-lifecycle">${evidence.boundaries.map((event) => `<details><summary><code>${escape(event.type)}</code><span>${escape(event.id)}</span></summary><pre>${escape(json(event.payload))}</pre></details>`).join('') || `<p>${ui('只有代理流量时无法确定原生轮次边界，保留为未知。', 'Proxy traffic alone cannot establish native turn boundaries; they remain unknown.')}</p>`}</div>
    ${evidence.executions.length ? `<h4>${ui('CLI 执行项', 'CLI execution items')}</h4><div class="cx-lifecycle">${evidence.executions.map(({ event, item }) => `<details><summary><code>${escape(item.type)}</code><span>${escape(item.status || event.type)} · ${escape(item.id || ui('无 item ID', 'No item ID'))}</span></summary><pre>${escape(json(event.payload))}</pre></details>`).join('')}</div><p class="cx-scope-note">${ui('item.completed 表示该项结束，不保证成功；以 status、exit_code 或 error 为准。CLI item ID 不冒充模型 call_id。', 'item.completed means the item ended, not necessarily successfully; check status, exit_code or error. CLI item IDs are not model call_id values.')}</p>` : ''}
    <details class="cx-source-reference"><summary>${ui('源码参照与观察边界', 'Source references and observation limits')}</summary><p>${ui('这是设计依据，不是补齐本次请求的证据。运行的桌面版本可能与参考源码不同。', 'These references explain the design, not missing evidence for this request. The running desktop version may differ from the referenced source.')}</p><ul>
      <li><a href="https://github.com/openai/codex/blob/main/codex-rs/exec/src/exec_events.rs" target="_blank" rel="noopener noreferrer">${ui('exec_events.rs（main，2026-12-12 查阅）', 'exec_events.rs (main, consulted 2026-12-12)')}</a>${ui('：Thread / Turn / Item 生命周期。', ': Thread / Turn / Item lifecycle.')}</li>
      <li><a href="${reference}/core/src/client.rs" target="_blank" rel="noopener noreferrer">${ui('client.rs（0.169.1）', 'client.rs (0.169.1)')}</a>${ui('：续接输入为前序 input + 按到达顺序收集的 OutputItemDone + 本次增量；不把终止响应再重复拼入。', ': Continuation input is prior input + OutputItemDone collected in arrival order + the current delta; the terminal response is not appended again.')}</li>
      <li><a href="${reference}/core/src/context_manager/history.rs" target="_blank" rel="noopener noreferrer">${ui('history.rs（0.169.1）', 'history.rs (0.169.1)')}</a>${ui('：历史按协议项保存；历史存储不等于单次网络请求。', ': History is stored as protocol items; stored history is not a single wire request.')}</li>
      <li><a href="${reference}/protocol/src/user_input.rs" target="_blank" rel="noopener noreferrer">${ui('user_input.rs（0.169.1）', 'user_input.rs (0.169.1)')}</a>${ui('：文本、图片、技能等原生输入类型。viewer 的普通文件附件是本地路径，不是虚构的 PDF 消息类型。', ': Native input types include text, images and skills. Regular viewer file attachments are local paths, not an invented PDF message type.')}</li></ul></details></section>`;
}

// Input categories are display hints, not extra messages or token estimates.
function inputKind({ value, parts }) {
  if (value?.type === 'additional_tools' || /_call(?:_output)?$/.test(value?.type) || value?.role === 'tool') return 'tools';
  if (parts.length && parts.every(part => part.group === 'registry')) return 'registry';
  if (parts.length === 1 && ['permissions', 'agents'].includes(parts[0].group)) return parts[0].group;
  if (['developer', 'system'].includes(value?.role)) return 'system';
  if (['user', 'assistant'].includes(value?.role) || typeof value === 'string') return 'message';
  return 'other';
}

function renderInputMap(nodes) {
  if (!nodes.length) return '';
  const kinds = [
    ['system', ui('指令', 'Instructions')], ['message', ui('消息', 'Messages')],
    ['permissions', ui('权限策略', 'Permissions')], ['agents', 'Agent Harness'], ['registry', ui('工具注册表', 'Tool Registry')],
    ['tools', ui('工具', 'Tools')], ['other', ui('其他协议项', 'Other items')]
  ];
  const present = new Set();
  const blocks = nodes.map(node => {
    const kind = inputKind(node);
    present.add(kind);
    const index = String(node.index + 1).padStart(2, '0');
    const label = escape([index, node.role, node.title !== node.role ? node.title : null].filter(Boolean).join(' · '));
    return `<button type="button" data-kind="${kind}" data-context-node="${node.id}" aria-label="${label}" title="${label}">${index}</button>`;
  });
  const legend = kinds.filter(([kind]) => present.has(kind)).map(([kind, label]) =>
    `<span data-kind="${kind}">${label}</span>`).join('');
  return `<div class="cx-input-map" role="group" aria-label="${ui('按顺序查看输入项', 'Inspect inputs in order')}">${blocks.join('')}</div>
    <div class="cx-input-legend">${legend}<small>${ui('每格一项，点击查看原文', 'One block per item. Select to inspect.')}</small></div>`;
}

function inputSummary(node, role) {
  if (node.parts.some(part => part.group === 'registry')) {
    const blocks = node.parts.map(part => {
      const path = part.group === 'registry'
        ? `<small>${ui('工具注册表', 'Tool Registry')} · ${escape(part.source)}</small>` : '';
      return `<span>${escape(part.title)}${path}</span>`;
    });
    return `<span class="cx-sequence-title cx-registry-blocks">${blocks.join('')}</span>`;
  }
  const phase = node.role === 'assistant' && node.value.phase;
  const title = phase === 'commentary' ? ui('进度说明', 'Progress update')
    : phase === 'final_answer' ? ui('最终回答', 'Final answer') : node.title;
  const preview = readableContextText(node.value).replace(/\s+/g, ' ').trim().slice(0, 100);
  const showTitle = title !== role || !preview;
  return `<span class="cx-sequence-title">${escape(showTitle ? title : preview)}${showTitle && preview ? `<small>${escape(preview)}</small>` : ''}</span>`;
}

function renderInputRow(node, context, requestNumbers) {
  const kind = inputKind(node);
  const role = node.value?.type === 'additional_tools' ? ui('工具定义', 'Definitions') : kind === 'tools' && !node.value?.role
    ? (/_output$/.test(node.role) ? ui('工具回传', 'Result') : ui('工具调用', 'Call'))
    : node.role;
  const source = context.scope === 'linked'
    ? { sent: ui('本次发送', 'Sent this time'), history: ui('历史输入', 'Prior input'), response: ui('历史输出', 'Prior output') }[node.origin]
    : context.previous ? node.unchanged ? ui('未变', 'Unchanged') : ui('变化区段', 'Changed section') : '';
  const wire = context.scope === 'linked' && (kind === 'registry' || /_call_output$/.test(node.role))
    ? requestNumbers.get(node.requestId) : null;
  const request = wire ? ui('请求 ', 'Request ') + String(wire).padStart(2, '0') + ' · ' : '';
  return `<li data-kind="${kind}"><button type="button" data-context-node="${node.id}">
    <span class="cx-order">${String(node.index + 1).padStart(2, '0')}</span>
    <span class="cx-role" title="${escape(node.role)}">${escape(role)}</span>
    ${inputSummary(node, role)}
    <span class="cx-sequence-state">${request}${escape(source)}</span>
  </button></li>`;
}

function renderReply(context, renderMarkdown) {
  if (!context.reply) return '';
  const label = context.replySource === 'model' ? ui('本次模型回复', 'Model reply') : ui('本轮最终回复 · CLI', 'Turn reply · CLI');
  const text = renderMarkdown ? renderMarkdown(context.reply) : `<pre>${escape(context.reply)}</pre>`;
  return `<details class="cx-reply" data-kind="message" open>
    <summary><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>
      <span class="cx-role">assistant</span><span class="cx-sequence-title">${label}</span>
      <span class="cx-sequence-state">${ui('输出 · 不计入本次输入', 'Output · not part of this input')}</span></summary>
    <div class="conversation-bubble-text" tabindex="0">${text}</div>
  </details>`;
}

function renderOverview(context, nodes, renderMarkdown) {
  const inputNodes = nodes.filter((node) => node.group === 'input');
  const requestNumbers = new Map(context.sequence.entries.map(entry => [entry.requestId, entry.wireIndex]));
  const reply = renderReply(context, renderMarkdown);
  const linked = context.scope === 'linked';
  const parts = [
    { label: 'instructions', value: context.body.instructions, target: 'system' },
    { label: context.inputKey, value: context.body[context.inputKey], target: 'input' },
    { label: 'tools', value: context.body.tools, target: 'tools' }
  ].filter((part) => part.value != null).map((part) => ({ ...part, length: size(part.value) }));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const icons = {
    system: 'M4 3h12v14H4zM7 7h6M7 10h6M7 13h3',
    skills: 'm10 2 2.2 5.8L18 10l-5.8 2.2L10 18l-2.2-5.8L2 10l5.8-2.2z',
    tools: 'm7 5-5 5 5 5m6-10 5 5-5 5m-2-12L9 17',
    input: 'M6 5h12M6 10h12M6 15h12M2 5h.2M2 10h.2M2 15h.2',
    permissions: 'M10 2 3 5v5q0 5 7 8 7-3 7-8V5zM7 10l2 2 4-4',
    agents: 'M7 2h6v5H7zM10 7v3M5 13v-3h10v3M2 13h6v5H2zM12 13h6v5h-6z',
    registry: 'M3 3h14v5H3zM3 12h14v5H3zM6 5.5h1M6 14.5h1'
  };
  const labels = new Map(contextGroups());
  function layer(id) {
    const count = directoryEntries(nodes, id).length;
    return `<button type="button" data-context-group="${id}"><svg viewBox="0 0 20 20" class="sidebar-icon" aria-hidden="true"><path d="${icons[id]}"/></svg><span>${labels.get(id)}</span><b>${number(count)}</b></button>`;
  }
  const extra = ['permissions', 'agents', 'registry'].filter(id => nodes.some(node => node.group === id));
  return `<div class="cx-reader-title"><h3>${context.scope === 'linked' ? ui('会话上下文', 'Session context') : ui('本次模型输入', 'Wire input')}</h3>
    <button type="button" data-context-part="body">${ui('原始请求', 'Raw request')}</button></div>
    <div class="cx-overview-counts">${['system', 'skills', 'tools', 'input'].map(layer).join('')}
      ${extra.length ? `<div class="cx-policy-links">${extra.map(layer).join('')}</div>` : ''}</div>
    <details class="cx-method"><summary>${ui('关联来源与传输结构', 'Linked sources and wire structure')} · ${context.chain.ancestry.length} ${ui('次请求', 'requests')}</summary>
      <div class="cx-lineage">${context.chain.ancestry.map((record) => `<button type="button" data-context-request="${escape(record.event.id)}">${ui('网络请求', 'Wire request')} ${context.requests.findIndex((entry) => entry.id === record.event.id) + 1}${record === context.chain.current ? ui(' · 当前', ' · Current') : ui(' + 输出', ' + Output')}</button>`).join('<span aria-hidden="true"> → </span>')}</div>
      <p class="cx-scope-note">${context.scope === 'linked' ? ui('按原生输入顺序还原截至这次调用的上下文，包含历史消息、工具调用和结果，不包含这次调用之后的内容。全量重发作为新基线；压缩前的原始请求仍可在“会话请求历史”追溯。', 'Context in native input order before this call, including prior messages, tool calls and results, never later input. Full resends establish a new baseline; pre-compaction requests remain in Session request history.') : ui(`仅展示实际发送的 ${context.sentInput.length} 个输入项；续接时不包含未重发的历史。`, `Only the ${context.sentInput.length} input items actually sent are shown; continuation history not resent is excluded.`)}</p>
      <div class="cx-harness-entry"><span>${ui('一次模型请求不是整个 Agent Turn', 'One model request is not the entire agent Turn')}</span><button type="button" data-context-node="harness">${ui('查看原生会话与执行链路', 'Inspect native session and execution trace')}</button></div>
      <section class="cx-composition"><div class="cx-section-title"><h4>${ui('传输结构', 'Wire structure')}</h4><span>${ui('字段序列化字符 · 非 token', 'Serialized field characters, not tokens')}</span></div><div class="cx-size-bar">${parts.map((part) => `<button type="button" data-context-group="${part.target}" style="flex-grow:${part.length / (total || 1)}" title="${escape(part.label)} · ${number(part.length)} ${ui('字符', 'chars')}"><span>${escape(part.label)}</span></button>`).join('')}</div><div class="cx-size-legend">${parts.map((part) => `<span>${escape(part.label)} <b>${number(part.length)}</b></span>`).join('') || `<span>${ui('没有内联上下文字段', 'No inline context fields')}</span>`}</div></section>
    </details>
    <section><div class="cx-section-title"><h4>${linked ? ui('上下文装配链', 'Context assembly chain') : ui('输入装配顺序', 'Input assembly order')}</h4>
      ${reply ? `<button type="button" data-jump-reply>${ui('跳到回复', 'Jump to reply')} <span aria-hidden="true">↓</span></button>`
        : `<span>${linked ? ui('历史输入 → 历史输出 → 当前增量', 'Prior input → prior output → current delta') : context.previous ? ui(`${context.commonPrefix} 项前缀未变`, `${context.commonPrefix} unchanged prefix items`) : ui('首个保留请求', 'First retained request')}</span>`}</div>
    ${renderInputMap(inputNodes)}
    ${context.body.instructions != null ? `<div class="cx-sequence-caption">${ui('instructions 为独立顶层字段，不属于下方 input 序列。', 'instructions is a separate top-level field, not part of the input sequence below.')}</div>` : ''}
    <ol class="cx-sequence">${inputNodes.map(node => renderInputRow(node, context, requestNumbers)).join('') || `<li class="cx-empty-inline">${ui('没有内联输入；可能是预热请求或使用了服务端引用。', 'No inline input; this may be a prewarm request or use a server-side reference.')}</li>`}
      ${linked && reply ? `<li data-origin="current-output">${reply}</li>` : ''}</ol>
    ${linked ? '' : reply}</section>
    <section class="cx-delta"><div class="cx-section-title"><h4>${ui('相邻请求变化', 'Changes between adjacent requests')}</h4><button type="button" data-context-group="changes">${ui('查看差异', 'View differences')}</button></div><p>${context.previous ? ui(`${context.changes.length} 个顶层字段变化；${context.commonPrefix} 个输入项前缀相同。变化区段不等于全部新增。`, `${context.changes.length} top-level fields changed; ${context.commonPrefix} input prefix items match. Changed sections are not necessarily all new.`) : ui('当前保留记录中没有上一请求，无法比较。', 'No previous request is retained for comparison.')}</p></section>`;
}

function renderRegistry(context, entries, total) {
  const requestNumbers = new Map(context.requests.map((request, index) => [request.id, index + 1]));
  const changes = entries.filter(entry => ['add', 'remove', 'restore'].includes(entry.action)).length;
  const rows = entries.map(entry => {
    const request = requestNumbers.get(entry.requestId || context.event.id);
    const action = entry.action === 'initial' || entry.action === 'notice' ? entry.title : entry.label;
    const targets = entry.action === 'initial' ? [] : entry.names;
    const origin = entry.origin === 'history' ? ui('历史输入', 'Prior input') : ui('本次发送', 'Sent this time');
    return `<li>${registryMarker(entry.action)}
      <button type="button" class="cx-registry-row" data-context-node="${entry.id}">
        <span class="cx-registry-event"><strong>${escape(action)}</strong>${targets.map(name => `<code>${escape(name)}</code>`).join('')}</span>
        <span class="cx-registry-source">${request ? ui('请求 ', 'Request ') + request + ' · ' : ''}${escape(entry.source)}</span>
        <span class="cx-registry-origin">${origin}</span>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg>
      </button></li>`;
  }).join('');
  const count = total === entries.length ? total : `${entries.length}/${total}`;
  const empty = total ? ui('无匹配记录，请更换搜索词。', 'No matching records. Try another search.')
    : ui('所选输入中没有工具目录声明。', 'No registry declarations in the selected input.');
  return `<div class="cx-reader-title"><div><span class="cx-kicker">TOOL REGISTRY</span>
    <h3>${ui('工具注册表', 'Tool Registry')}</h3></div>
    <button type="button" data-context-group="tools">${ui('查看工具定义', 'Tool definitions')}</button></div>
    <p class="cx-scope-note">${ui('按输入顺序展示延迟加载的工具命名空间声明，不代表工具已执行或当前可用。', 'Deferred namespace declarations in input order. They do not prove execution or current availability.')}</p>
    <div class="cx-section-title"><h4>${ui('声明记录', 'Declaration timeline')}</h4><span>${ui(`${count} 条记录 · ${changes} 次变更`, `${count} records · ${changes} changes`)}</span></div>
    ${rows ? `<ol class="cx-registry">${rows}</ol>` : `<p class="cx-scope-note">${empty}</p>`}`;
}

function registryNotice(context, node) {
  const parts = node.group === 'registry' ? [node] : node.parts || [];
  if (!parts.some(part => ['add', 'remove', 'restore'].includes(part.action))) return '';
  const index = node.inputIndex ?? node.index;
  const current = context.origins[index];
  const previous = context.origins[index - 1];
  // Adjacent rows in a linked snapshot can come from different wire requests.
  const afterResult = current?.requestId && previous?.requestId === current.requestId &&
    previous.origin !== 'response' && /_call_output$/.test(previous.value?.type);
  const order = afterResult ? ui(
    '同一请求中，工具回传在前，目录声明在后。',
    'The tool result and catalog declaration were sent in that order in the same request. '
  ) : '';
  const meaning = ui('Codex 可在下一次模型请求前更新工具目录。这条声明不代表调用了列出的工具。',
    'Codex can update the tool catalog before the next model request. This declaration is not a call to the listed tools.');
  return `<p class="cx-notice cx-registry-notice">${order}${meaning}</p>`;
}

function renderNode(context, node, nodes, visible, renderMarkdown) {
  if (!node || node.id === 'overview') return renderOverview(context, nodes, renderMarkdown);
  if (node.id === 'history') {
    const activeIds = new Set(context.chain.ancestry.map((record) => record.event.id));
    return `<div class="cx-reader-title"><h3>${ui('会话请求历史', 'Session request history')}</h3><span>${context.conversationRecords.length}</span></div><p class="cx-scope-note">${ui('保留截至当前请求的所有已捕获调用，包括重发、重试和压缩前的记录。这里是审计历史，不是把所有请求重复拼入当前模型输入。', 'All captured calls through the selected request, including resends, retries and pre-compaction records. This is audit history, not extra input appended to the current model context.')}</p><div class="cx-session-history">${context.conversationRecords.map((record) => `<section><h4><button type="button" data-context-request="${escape(record.event.id)}">${ui('网络请求', 'Wire request')} ${context.requests.findIndex((entry) => entry.id === record.event.id) + 1}</button><span>${activeIds.has(record.event.id) ? ui('当前上下文来源', 'Current snapshot source') : ui('历史记录', 'Audit record')}</span></h4><p><code>${escape(record.body.client_metadata?.turn_id || `run ${record.event.runId}`)}</code></p><details><summary>${ui('原始请求', 'Raw request')}</summary><pre>${escape(json(record.body))}</pre></details><details><summary>${ui('本次响应', 'Response')} · ${record.output.length}</summary><pre>${escape(json(record.output))}</pre></details></section>`).join('')}</div>`;
  }
  if (node.id === 'json') {
    const source = formatContextJson(context);
    return `<div class="cx-reader-title"><h3>${context.scope === 'linked' ? ui('当前上下文 JSON', 'Current context JSON') : ui('本次请求 JSON', 'This request JSON')}</h3><button type="button" data-context-json="download">${ui('下载 JSON', 'Download JSON')}</button></div>
      <details class="cx-json-description"><summary>${ui('导出范围', 'Export scope')} · ${number(source.length)} ${ui('字符', 'chars')}</summary><p class="cx-scope-note">${context.scope === 'linked' ? ui('context 保留本次模型参数和展开后的输入序列，每项内容只出现一次；selection 标明具体调用。续接引用单独放在 transport，不与完整输入同时伪装成可重放请求。原始请求及响应可另行下载审计包。', 'context contains this call\'s parameters and expanded input, each item once; selection identifies the exact call. Continuation references remain separately in transport, not combined with full input as a replayable request. Raw requests and responses are available in a separate audit download.') : ui('网络实际发送的原始请求 JSON。查看完整的已捕获历史，请切换“会话上下文”。', 'The original wire request JSON. Switch to Session context for the captured history.')}<br>${ui('2 空格缩进，不因搜索或分组而裁剪。分享前请检查敏感信息。', '2-space indentation, never filtered by search or category. Review sensitive content before sharing.')}</p>
      <button type="button" data-context-audit="download">${ui('下载原始请求与响应审计包', 'Download raw request / response audit')}</button></details>
      ${context.chain.issues.map((issue) => `<p class="cx-warning">${escape(lineageMessage(issue))}</p>`).join('')}
      <div class="cx-json-toolbar" role="group" aria-label="${ui('JSON 显示选项', 'JSON display options')}">
        <div class="cx-json-modes"><button type="button" data-json-mode="tree" aria-pressed="true">${ui('折叠视图', 'Tree view')}</button><button type="button" data-json-mode="source" aria-pressed="false">${ui('格式化原文', 'Formatted source')}</button></div>
        <div class="cx-json-tree-actions"><button type="button" data-json-tree-action="level">${ui('展开一层', 'Expand one level')}</button><button type="button" data-json-tree-action="expand">${ui('全部展开', 'Expand all')}</button><button type="button" data-json-tree-action="collapse">${ui('全部折叠', 'Collapse all')}</button></div>
      </div>
      <p class="cx-json-hint">${ui('点击箭头 / Enter 展开；复制与下载始终保留完整内容。', 'Arrow / Enter to expand. Copy and download always include the full content.')}</p>
      <div class="cx-json-tree" aria-label="${ui('可折叠的完整 JSON', 'Full collapsible JSON')}">${renderJsonTree(buildContextExport(context))}</div>
      <pre class="cx-full-json" tabindex="0" aria-label="${ui('完整格式化 JSON', 'Full formatted JSON')}" hidden>${escape(source)}</pre>`;
  }
  if (node.id === 'harness') {
    return `${renderHarnessEvidence(context)}<div class="cx-reader-title"><h3>${ui('模型工具调用与回传', 'Model tool calls and results')}</h3></div><p class="cx-scope-note">${ui('按显式 call_id 关联截至选中请求的调用和回传，另展示这次请求产生的调用，但不纳入更晚请求的结果。上方 CLI 证据是整个 run 的独立审计记录，不属于当前模型输入。重复回传保留，不把历史重发当作新执行。', 'Explicit call_id links through the selected request, plus calls emitted by this response, never results from later requests. CLI evidence above is a separate run-wide audit, not current model input. Repeated results remain visible; resends are not new executions.')}</p><div class="cx-harness">${context.chain.calls.map((call) => `<section><h4>${escape(call.item.name || call.item.type)}</h4><code>${escape(call.item.call_id || ui('缺少 call_id', 'Missing call_id'))}</code><div class="cx-call-stages"><div><b>${ui('模型发起调用', 'Model-initiated call')}</b><button type="button" data-context-request="${escape(call.requestId)}">${ui('定位请求', 'Locate request')}</button>${textDocument(readableContextText(call.item))}</div><div><b>${ui('后续请求回传', 'Results in subsequent requests')}</b>${call.results.map((result) => `<details><summary>${escape(result.source)} · ${ui('查看结果', 'View result')}</summary>${textDocument(readableContextText(result.value))}<button type="button" data-context-request="${escape(result.requestId)}">${ui('定位回传请求', 'Locate result request')}</button></details>`).join('') || `<p>${ui('截至此请求尚无匹配回传', 'No matching result through this request')}</p>`}</div></div></section>`).join('') || `<p>${ui('尚未捕获模型发起的工具调用。工具定义不等于工具执行。', 'No model-initiated tool calls captured yet. Tool definitions are not tool executions.')}</p>`}</div>`;
  }
  if (node.group === 'directory') {
    const entries = directoryEntries(nodes, node.targetGroup);
    if (node.targetGroup === 'registry') return renderRegistry(context, directoryEntries(visible, 'registry'), entries.length);
    return `<div class="cx-reader-title"><h3>${escape(node.title)}</h3><span>${entries.length} ${ui('项', 'items')}</span></div><div class="cx-directory-list">${entries.map((entry) => `<section>${nodeButton(entry, node.id)}<code>${escape(entry.source)}</code><p>${escape(directoryPreview(entry).slice(0, 180))}</p></section>`).join('') || `<p>${ui('此视图没有捕获到对应内容。可切换“关联上下文”检查历史；这不代表服务端没有这些内容。', 'No matching content was captured in this view. Switch to Linked context to inspect history; this does not imply the server lacks this content.')}</p>`}</div>`;
  }
  const raw = `<details class="cx-raw"><summary>${ui('原始字段 / JSON', 'Raw fields / JSON')}</summary><pre>${escape(json(node.rawValue ?? node.value))}</pre></details>`;
  const metadata = `<div class="cx-provenance"><code>${escape(node.source)}</code>${node.requestId ? `<button type="button" data-context-request="${escape(node.requestId)}">${ui('来源请求', 'Source request')} ${context.requests.findIndex((entry) => entry.id === node.requestId) + 1}</button>` : ''}${node.role ? `<span>role: ${escape(node.role)}</span>` : ''}<span>${number(size(node.value))} ${ui('序列化字符', 'serialized characters')}</span>${node.start != null ? `<span>${ui('字符区间', 'Character range')} [${node.start}, ${node.end})</span>` : ''}</div>`;
  let content;
  if (node.group === 'changes') {
    const renderSide = (value) => Array.isArray(value) ? `<p>${value.length} ${ui('项', 'items')}</p>${value.map((item, index) => `<details class="cx-diff-item"><summary>${index + 1} · ${escape(item?.role || item?.name || item?.type || 'text')}</summary>${textDocument(readableContextText(item))}</details>`).join('')}` : `<pre>${escape(json(value) || ui('（不存在）', '(not present)'))}</pre>`;
    content = `<p class="cx-notice">${{ added: ui('新增字段', 'Added field'), removed: ui('移除字段', 'Removed field'), changed: ui('字段已变化', 'Changed field') }[node.value.kind]} · ${ui('对比请求', 'Compare requests')} ${context.position} → ${context.position + 1}${node.value.key === context.inputKey && context.body.previous_response_id ? `<br>${ui('当前请求使用增量续接。此处比较发送包，输入项变少不表示删除了历史上下文。', 'This request uses incremental continuation. This compares wire packets; fewer input items do not mean history was deleted.')}` : ''}</p><div class="cx-diff"><section><h4>${ui('上一请求', 'Previous request')}</h4>${renderSide(node.value.before)}</section><section><h4>${ui('当前请求', 'Current request')}</h4>${renderSide(node.value.after)}</section></div>`;
  } else if (node.group === 'tools') {
    const tool = node.value?.function || node.value || {};
    const children = nodes.filter(entry => entry.group === 'tools' && entry.namespace === node.name &&
      entry.locations.some(child => node.locations.some(parent =>
        child.requestId === parent.requestId && child.source.startsWith(parent.source + '.tools['))));
    content = textDocument(readableContextText(tool.description) || ui('未提供工具描述。', 'No tool description provided.')) + (node.isNamespace ? `<h4>${ui('命名空间内的工具', 'Tools in this namespace')}</h4><div class="cx-tool-links">${children.map((child) => nodeButton(child, node.id)).join('')}</div>` : schemaTable(tool.parameters)) + raw;
  } else if (node.group === 'parameters') {
    content = `<dl class="cx-parameters">${Object.entries(node.value).map(([key, value]) => `<div><dt>${escape(key)}</dt><dd><pre>${escape(typeof value === 'string' ? value : json(value))}</pre></dd></div>`).join('')}</dl>`;
  } else {
    const value = node.value;
    const callId = value?.call_id || value?.tool_call_id;
    const related = callId ? nodes.filter((entry) => entry.group === 'input' && entry.value !== value && (entry.value?.call_id || entry.value?.tool_call_id) === callId) : [];
    const linkedSkills = node.group === 'system' || node.group === 'input' ? nodes.filter(entry => entry.group === 'skills' && !entry.catalog && entry.locations.some(location =>
      location.requestId === node.requestId && (location.source === node.source || location.source.startsWith(`${node.source}.`)))) : [];
    const links = [];
    if (node.inputIndex != null && ['registry', 'permissions', 'agents'].includes(node.group)) {
      const title = contextGroups().find(([id]) => id === node.group)[1];
      links.push(`<button type="button" data-context-group="${node.group}">${ui('返回', 'Back to ')}${title}</button>`,
        `<button type="button" data-context-node="input:${node.inputIndex}">${ui('完整输入', 'Full input')} #${node.inputIndex + 1}</button>`);
    }
    for (const part of node.parts || []) {
      if (['registry', 'permissions', 'agents'].includes(part.group)) links.push(nodeButton(part, node.id));
    }
    content = `${links.length ? `<div class="cx-layer-links">${links.join('')}</div>` : ''}
      ${registryNotice(context, node)}
      ${node.group === 'skills' ? `<p class="cx-notice">${ui('从原文提取的技能声明或指令，不代表本轮已调用该技能。', 'Skill declarations or instructions extracted from the original text, not evidence that the skill ran this turn.')}</p>` : ''}
      ${node.root ? `<p>${ui('技能根目录', 'Skill root')} <code>${escape(node.root)}</code></p>` : ''}
      ${callId ? `<p class="cx-notice">call_id: ${escape(callId)} ${related.length ? '' : ui('· 当前输入中未找到配对项', '· No paired item found in the current input')}</p>${related.map((entry) => nodeButton(entry, node.id)).join('')}` : ''}
      ${linkedSkills.length ? `<div class="cx-inline-links"><span>${ui('包含 Skills', 'Contains Skills')}</span>${linkedSkills.map((entry) => nodeButton(entry, node.id)).join('')}</div>` : ''}
      ${value?.type === 'additional_tools' ? `<p class="cx-notice">${ui('此输入项注入工具定义。到 Tools 中按命名空间查看工具描述和参数。', 'This input item injects tool definitions. Browse Tools by namespace for descriptions and parameters.')}</p><button type="button" data-context-group="tools">${ui('查看工具结构', 'View tool structure')}</button>` : textDocument(readableContextText(value)) + renderCapturedImages(value, node.source)}${raw}`;
  }
  return `<div class="cx-reader-title"><div><span class="cx-kicker">${escape(node.group.toUpperCase())}</span><h3>${escape(node.title)}</h3></div><button type="button" data-context-copy="${escape(node.id)}">${ui('复制内容', 'Copy content')}</button></div>${metadata}${declarationSources(context, node)}${node.origin === 'declaration' ? `<p class="cx-notice">${ui('历史请求中的顶层声明，仅作为关联证据展示，不保证仍在当前请求中生效。', 'A top-level declaration from a prior request, shown only as linked evidence; it may no longer apply to this request.')}</p>` : ''}${content}`;
}

export function renderContextWorkbench(context, { selectedNode = 'overview', group = 'all', query = '', directoryOpen = true, renderMarkdown } = {}) {
  const nodes = buildContextNodes(context);
  const selected = nodes.find((node) => node.id === selectedNode) || nodes[0];
  const needle = query.trim().toLowerCase();
  const visible = nodes.filter((node) => !needle || `${node.title} ${node.root || ''} ${node.source || ''} ${readableContextText(node.value)}`.toLowerCase().includes(needle)
    || node.locations?.some(location => location.source?.toLowerCase().includes(needle)));
  const requestButtons = context.requests.map((event, index) => {
    const step = context.sequence.entries[index];
    const metrics = context.requestMetrics.get(event.id);
    if (!metrics) {
      return `<button type="button" class="cx-call" disabled><span class="cx-call-index">${String(index + 1).padStart(2, '0')}</span><b>${ui('请求体不可用', 'Request body unavailable')}</b></button>`;
    }
    const body = event.payload?.request_body || {};
    const input = body.input ?? body.messages;
    const count = Array.isArray(input) ? input.length : input == null ? 0 : 1;
    const phase = requestTransportMode(event);
    const phaseLabel = ui(phase, { '预热 / 设置': 'Prewarm / setup', '引用续接': 'Referenced continuation', '未带续接引用': 'No continuation reference' }[phase] || phase);
    const snapshotLabel = metrics.reference_chain_resolved ? ui('上下文输入', 'Context input') : ui('已捕获部分', 'Captured portion');
    return `<button type="button" class="cx-call" data-context-request="${escape(event.id)}" aria-pressed="${event.id === context.event.id}"><span class="cx-call-index">${String(index + 1).padStart(2, '0')}</span><span><b>${step.setup ? ui('连接预热', 'Connection prewarm') : ui(`生成请求 ${step.generationIndex}`, `Generation request ${step.generationIndex}`)}</b><small>${step.retry ? ui('重试 · ', 'Retry · ') : ''}${phaseLabel} · run ${escape(event.runId)}</small>${step.setup ? '' : `<small class="cx-call-context" data-context-items="${metrics.context_input_items}" data-context-characters="${metrics.context_input_characters}">${snapshotLabel} ${metrics.context_input_items} ${ui('项', 'items')} · ${number(metrics.context_input_characters)} ${ui('字符', 'chars')}</small>`}<small class="cx-call-wire" title="${ui('解码后 JSON.stringify(body) 的紧凑 JSON UTF-16 字符数，包含参数和图片编码，不是实际传输字节；不等于完整上下文，字符数不是 token 数。', 'UTF-16 characters in the decoded, compact JSON.stringify(body), including parameters and encoded images, not actual transmitted bytes; not the full context. Characters are not tokens.')}">${ui('本次发送', 'Sent')} ${count} ${ui('项', 'items')} · ${number(metrics.wire_request_characters)} ${ui('字符', 'chars')}</small></span></button>`;
  }).join('');
  const warning = context.truncated ? ui('捕获已截断，结构不完整。', 'Capture truncated; the structure is incomplete.') : !context.sourceAvailable ? ui('原始网络帧已不在缓存，无法核对捕获完整性。', 'Original wire frame unavailable; capture integrity cannot be verified.') : '';
  const directory = `<aside class="cx-outline"><details class="cx-directory" ${directoryOpen ? 'open' : ''}><summary>${ui('上下文目录', 'Context directory')}</summary><label class="cx-search"><span>${ui('查找名称或内容', 'Find name or content')}</span><input id="contextNodeSearch" type="search" placeholder="${ui('搜索上下文…', 'Search context…')}" value="${escape(query)}" /></label>
    <nav aria-label="${ui('上下文结构', 'Context structure')}">${nodeButton(nodes[0], selected.id)}${nodeButton(nodes.find((node) => node.id === 'json'), selected.id)}${contextGroups().map(([id, title, subtitle]) => {
      const children = visible.filter((node) => node.group === id);
      const total = directoryEntries(nodes, id).length;
      const originals = originalDeclarations(children, id, selected.id);
      const buttons = children.filter(node => !node.container).map(node => nodeButton(node, selected.id)).join('');
      return `<details class="cx-group" data-context-directory="${id}" ${group === id || selected.group === id || needle ? 'open' : ''}><summary><button type="button" data-context-group="${id}" aria-current="${selected.targetGroup === id}">${title}</button><b>${total}</b></summary><p>${subtitle}</p>${buttons + originals || `<p>${needle ? ui('无匹配内容', 'No matching content') : ui('没有内联内容', 'No inline content')}</p>`}</details>`;
    }).join('')}${nodeButton(nodes.at(-1), selected.id)}</nav></details></aside>`;
  return { nodes, selected, html: `<div class="cx-workbench">
    <aside class="cx-navigation" aria-label="${ui('调用与上下文', 'Calls and context')}"><details class="cx-calls" open><summary class="cx-column-title"><span>${ui('网络请求', 'Wire requests')}</span><b>${context.requests.length}</b></summary><p class="cx-call-counts">${ui(`${context.sequence.generation} 次生成请求 · ${context.sequence.prewarm} 次预热`, `${context.sequence.generation} generation requests · ${context.sequence.prewarm} prewarm`)}${context.sequence.retries ? ui(` · 其中 ${context.sequence.retries} 次重试`, ` · includes ${context.sequence.retries} retries`) : ''}</p><div class="cx-call-list">${requestButtons}</div></details>${directory}</aside>
    <section class="cx-context"><header class="cx-request-head"><div><span class="cx-kicker">CONTEXT EXPLORER</span><strong>${context.sequence.selected.setup ? ui('连接预热', 'Connection prewarm') : ui(`生成请求 ${context.sequence.selected.generationIndex} / ${context.sequence.generation}`, `Generation request ${context.sequence.selected.generationIndex} / ${context.sequence.generation}`)} <span>/ ${escape(context.body.model || context.event.payload?.model || ui('未知模型', 'Unknown model'))}</span></strong></div><div class="cx-paging">${context.position > 0 ? `<button type="button" ${requestTarget(context, context.requests[context.position - 1].id)}>${ui('上一调用', 'Previous call')}</button>` : ''}${context.position < context.requests.length - 1 ? `<button type="button" ${requestTarget(context, context.requests[context.position + 1].id)}>${ui('下一调用', 'Next call')}</button>` : ''}<button type="button" ${requestTarget(context, context.sequence.latest.requestId, 'latest')}>${ui('最新上下文', 'Latest context')}</button><button type="button" data-context-node="overview">${ui('回到总览', 'Back to overview')}</button></div></header>
    <nav class="cx-scope" aria-label="${ui('上下文观察范围', 'Context inspection scope')}"><button type="button" data-context-scope="linked" aria-pressed="${context.scope === 'linked'}">${ui('会话上下文', 'Session context')}</button><button type="button" data-context-scope="sent" aria-pressed="${context.scope !== 'linked'}">${ui('原始请求', 'Wire request')} · ${context.sentInput.length}</button><button type="button" data-context-node="history" aria-pressed="${selected.id === 'history'}">${ui('会话请求历史', 'Session request history')}</button><button type="button" data-context-node="harness" aria-pressed="${selected.id === 'harness'}">${ui('工具执行链路', 'Tool execution trace')} · ${context.chain.calls.length}</button><div class="cx-json-actions"><button type="button" data-context-node="json" aria-pressed="${selected.id === 'json'}">${context.scope === 'linked' ? ui('上下文 JSON', 'Context JSON') : ui('请求 JSON', 'Request JSON')}</button><button type="button" data-context-json="copy" aria-label="${context.scope === 'linked' ? ui('复制当前调用的上下文 JSON', 'Copy context JSON for this call') : ui('复制本次原始请求 JSON', 'Copy this raw request JSON')}">${context.scope === 'linked' ? ui('复制当前快照', 'Copy current snapshot') : ui('复制本次 JSON', 'Copy request JSON')}</button></div></nav>
    <p class="cx-handoff" role="status"></p>
    <p class="cx-copy-status" role="status" aria-live="polite"></p>
    ${renderCoverage(context)}
    ${warning ? `<p class="cx-warning">${warning}</p>` : ''}
    ${context.legacyReplay ? `<p class="cx-warning">${ui('此请求包含旧版 viewer 拼接的历史文本，不代表 Codex 原生多轮上下文。原始内容保留，未伪装拆分。', 'This request contains history text assembled by an older viewer, not native Codex multi-turn context. Original content is preserved without artificial splitting.')}</p>` : ''}
    <div class="cx-body">
    <article class="cx-reader" aria-label="${ui('上下文内容', 'Context content')}" tabindex="-1">${renderNode(context, selected, nodes, visible, renderMarkdown)}</article></div>
    <footer class="cx-footnote">${ui('仅展示捕获内容 · Skills 是原文的提取视图 · 字符数不是 token 数', 'Captured evidence only · Skills are extracted views · Characters are not tokens')}</footer></section></div>` };
}
