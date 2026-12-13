import { projectName } from './session-navigation.js';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const svg = (kind, path) => `<svg class="file-tree-icon file-tree-icon-${kind}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const chevron = svg('chevron', '<path d="m7.5 5 5 5-5 5"/>');

export function fileTreeToggleState(expanded) {
  const open = expanded.has('');
  return {
    open,
    label: open ? '收起目录' : '展开目录',
    icon: svg('toggle', `<path d="M5 5V3h12v12h-2M3 7h10v10H3zm3 5h4${open ? '' : 'M8 10v4'}"/>`),
    nextExpanded: open ? new Set() : new Set(['']),
  };
}

export function fileTreeIcon(name, type = 'file', expanded = false) {
  if (type === 'directory') return expanded
    ? svg('folder-open', '<path d="M2.5 15.5V5a1 1 0 0 1 1-1h4l2 2h6a1 1 0 0 1 1 1v2M3 16h12l3-7H6z"/>')
    : svg('folder', '<path d="M2.5 5a1 1 0 0 1 1-1h4l2 2h7a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/>');
  const extension = String(name).split('.').at(-1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif'].includes(extension)) {
    return svg('image', '<rect x="3" y="3" width="14" height="14" rx="2"/><circle cx="7" cy="7" r="1.5"/><path d="m3 14 4-4 3 3 3-4 4 5"/>');
  }
  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'html', 'css', 'py', 'rs', 'go', 'sh'].includes(extension)) {
    return svg('code', '<path d="m6 6-4 4 4 4m8-8 4 4-4 4m-3-10-2 12"/>');
  }
  return svg('file', '<path d="M5 2.5h6l4 4v11H5zm6 0v4h4M8 10h4m-4 3h4"/>');
}

export function renderFileTree({ root = '', entries = new Map(), expanded = new Set(['']), loading = new Set(), errors = new Map(), truncated = new Set(), selected = null } = {}) {
  if (!root) return '<p class="workspace-tree-empty">请先选择项目目录。</p>';

  function row(entry, isRoot = false) {
    const relative = entry.relative;
    const directory = entry.type === 'directory';
    const open = directory && expanded.has(relative);
    const name = isRoot ? projectName(root) : entry.name;
    const label = `${directory ? '目录' : '文件'}：${relative || name}`;
    return `<li class="workspace-tree-item">
      <button type="button" class="workspace-tree-entry${isRoot ? ' workspace-tree-root-entry' : ''}${directory ? ' is-directory' : ' is-file'}${selected === relative ? ' is-selected' : ''}" data-workspace-relative="${escape(relative)}" data-workspace-type="${directory ? 'directory' : 'file'}" aria-current="${selected === relative}"${directory ? ` aria-expanded="${open}"` : ''} aria-label="${escape(label)}" title="${escape(label)}">
        <span class="workspace-tree-caret${open ? ' is-open' : ''}" aria-hidden="true">${directory ? chevron : ''}</span>${fileTreeIcon(name, entry.type, open)}<span class="workspace-tree-name">${escape(name)}</span>
      </button>
      ${open ? `<div class="workspace-tree-children">${branch(relative)}</div>` : ''}
    </li>`;
  }

  function branch(relative) {
    if (loading.has(relative)) return '<p class="workspace-tree-loading" role="status">正在读取目录…</p>';
    if (errors.has(relative)) return `<div class="workspace-tree-error" role="status"><span>无法读取此目录</span><button type="button" data-workspace-retry="${escape(relative)}" title="${escape(errors.get(relative))}">重试</button></div>`;
    const children = entries.get(relative) || [];
    if (!entries.has(relative)) return '<p class="workspace-tree-loading" role="status">正在读取目录…</p>';
    if (!children.length) return '<p class="workspace-tree-empty">空目录</p>';
    return `<ul class="workspace-tree-list">${children.map((entry) => row(entry)).join('')}</ul>${truncated.has(relative) ? '<p class="workspace-tree-empty">目录较大，当前仅显示前 300 项。</p>' : ''}`;
  }

  return `<ul class="workspace-tree-list workspace-tree-root-list">${row({ name: projectName(root), relative: '', type: 'directory' }, true)}</ul>`;
}
