import { fileTreeIcon } from './file-tree.js';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function parentDirectoryPath(value) {
  const path = String(value || '').replaceAll('\\', '/').replace(/\/+$/, '');
  if (!path || /^[A-Za-z]:$/.test(path) || /^\/\/[^/]+\/[^/]+$/.test(path)) return null;
  const index = path.lastIndexOf('/');
  if (index < 0) return null;
  if (index === 0) return '/';
  if (/^[A-Za-z]:$/.test(path.slice(0, index))) return `${path.slice(0, index)}/`;
  return path.slice(0, index);
}

export function renderDirectoryEntries(entries, query = '') {
  const filter = query.trim().toLocaleLowerCase();
  const visible = entries.filter((entry) => String(entry.name).toLocaleLowerCase().includes(filter));
  if (!visible.length) return `<p class="project-picker-empty">${filter ? '当前目录中没有匹配项。' : '这个文件夹是空的，可以直接选择。'}</p>`;
  return visible.map((entry) => {
    const directory = entry.type === 'directory';
    const content = `${fileTreeIcon(entry.name, entry.type)}<span class="project-entry-name">${escape(entry.name)}</span><span class="project-entry-kind">${directory ? '文件夹' : '文件'}</span>${directory ? '<span aria-hidden="true">›</span>' : '<span></span>'}`;
    return directory
      ? `<button type="button" class="project-picker-entry" data-project-folder="${escape(entry.path)}" title="打开 ${escape(entry.path)}">${content}</button>`
      : `<div class="project-picker-entry is-file" title="${escape(entry.path)} · 文件不能作为工作目录">${content}</div>`;
  }).join('');
}

export function createProjectPicker({ dialog, getCurrentPath, isBusy, loadDirectory, onSelect, copyText }) {
  const find = (id) => dialog.querySelector(`#${id}`);
  const pathInput = find('projectPickerPath');
  const search = find('projectPickerSearch');
  const list = find('projectPickerList');
  const use = find('projectPickerUse');
  const back = find('projectPickerBack');
  const up = find('projectPickerUp');
  const copy = find('projectPickerCopy');
  const status = find('projectPickerStatus');
  const selection = find('projectPickerSelection');
  let current = '', entries = [], history = [], valid = false, loading = false, selecting = false;
  let controller, request = 0, opener;

  function sync() {
    const dirty = pathInput.value.trim() !== current;
    use.disabled = loading || selecting || !valid || dirty || isBusy();
    use.title = isBusy() ? '任务运行中不能切换工作目录' : dirty ? '请先打开输入的目录' : '将此文件夹设为后续任务的工作目录';
    copy.disabled = loading || !valid || dirty;
    back.disabled = loading || selecting || history.length === 0;
    up.disabled = loading || selecting || !current || !parentDirectoryPath(current);
    list.setAttribute('aria-busy', String(loading));
    selection.textContent = isBusy() ? '任务运行中，暂不能切换目录。' : loading ? '正在读取目录…' : !valid ? '请打开一个有效的文件夹。' : dirty ? '路径已修改，请按 Enter 或点击打开。' : current;
    selection.title = current;
  }

  async function navigate(path, { recordHistory = true, focusList = false } = {}) {
    const token = ++request;
    controller?.abort();
    controller = new AbortController();
    loading = true;
    valid = false;
    status.textContent = '';
    pathInput.value = path;
    search.value = '';
    list.innerHTML = '<p class="project-picker-empty">正在读取目录…</p>';
    sync();
    try {
      const data = await loadDirectory(path, { signal: controller.signal });
      if (token !== request || !dialog.open) return;
      if (typeof data.path !== 'string' || !data.path.trim()) throw new Error('服务器未返回有效的目录路径。');
      if (recordHistory && current && data.path !== current) history.push(current);
      current = data.path;
      entries = Array.isArray(data.entries) ? data.entries : [];
      pathInput.value = current;
      valid = true;
      list.innerHTML = renderDirectoryEntries(entries);
      list.scrollTop = 0;
      if (focusList) (list.querySelector('[data-project-folder]') || list).focus();
      status.textContent = data.truncated ? '目录较大，仅显示前 300 项；可直接输入目标文件夹路径。' : `${entries.filter((entry) => entry.type === 'directory').length} 个文件夹 · 文件仅供辨认项目`;
    } catch (error) {
      if (token !== request || error.name === 'AbortError') return;
      list.innerHTML = '<p class="project-picker-empty">无法打开此目录，请检查路径或返回上一级。</p>';
      status.textContent = error.message || '读取目录失败';
    } finally {
      if (token === request) { loading = false; sync(); }
    }
  }

  find('projectPickerLocation').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!selecting && pathInput.value.trim()) navigate(pathInput.value.trim());
  });
  pathInput.addEventListener('input', sync);
  search.addEventListener('input', () => {
    if (valid && !loading) list.innerHTML = renderDirectoryEntries(entries, search.value);
  });
  list.addEventListener('click', (event) => {
    const folder = event.target.closest('[data-project-folder]');
    if (folder && !selecting) navigate(folder.dataset.projectFolder, { focusList: true });
  });
  list.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...list.querySelectorAll('[data-project-folder]')];
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
    event.preventDefault();
    buttons[Math.max(0, Math.min(next, buttons.length - 1))].focus();
  });
  back.addEventListener('click', () => { if (history.length) navigate(history.pop(), { recordHistory: false }); });
  up.addEventListener('click', () => { const parent = parentDirectoryPath(current); if (parent) navigate(parent); });
  find('projectPickerCurrent').addEventListener('click', () => { if (!selecting) navigate(getCurrentPath()); });
  copy.addEventListener('click', async () => {
    try { await copyText(current); status.textContent = '已复制当前文件夹的完整路径。'; }
    catch { status.textContent = '复制失败，请选中地址栏中的路径手动复制。'; }
  });
  use.addEventListener('click', async () => {
    if (use.disabled) return;
    selecting = true;
    sync();
    const token = request;
    const signal = controller.signal;
    try {
      await onSelect(current, { signal });
      if (token === request && dialog.open) dialog.close();
    } catch (error) {
      if (token === request && error.name !== 'AbortError') status.textContent = error.message || '无法切换目录';
    } finally {
      if (token === request) { selecting = false; sync(); }
    }
  });
  find('projectPickerCancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    request++;
    controller?.abort();
    selecting = false;
    opener?.focus({ preventScroll: true });
  });

  return {
    sync,
    open() {
      if (dialog.open) return;
      opener = document.activeElement;
      history = [];
      current = '';
      dialog.showModal();
      navigate(getCurrentPath());
      pathInput.focus();
    },
  };
}
