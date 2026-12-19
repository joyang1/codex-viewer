import { getLocale, t } from './i18n.js';

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const literal = (value) => JSON.stringify(value) ?? 'null';
const pathId = (path) => JSON.stringify(path);

export function jsonValueAtPath(value, path) {
  for (const key of path) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

function renderKey(path) {
  if (!path.length) return '';
  const key = path.at(-1);
  return typeof key === 'number'
    ? `<span class="jt-index" data-i18n-aria-label="json.index" data-i18n-params="${escape(JSON.stringify({ index: key }))}" aria-label="${escape(t('json.index', { index: key }))}">${key}</span>`
    : `<span class="jt-key">${escape(literal(key))}</span><span class="jt-punctuation">: </span>`;
}

export function renderJsonTree(value, { path = [], openDepth = 1, openPaths = null } = {}) {
  const key = renderKey(path);
  const isCollection = value !== null && typeof value === 'object';
  const isLongString = typeof value === 'string' && value.length > 180;
  const count = isCollection ? Object.keys(value).length : 0;
  if ((!isCollection || count === 0) && !isLongString) {
    const type = value === null ? 'null' : typeof value;
    return `<div class="jt-line">${key}<span class="jt-value jt-${type}">${escape(literal(value))}</span></div>`;
  }
  const id = pathId(path);
  const open = openPaths ? openPaths.has(id) : !isLongString && path.length < openDepth;
  const preview = isLongString ? `${literal(value.slice(0, 100))}…` : Array.isArray(value) ? '[…]' : '{…}';
  const metaKey = isLongString ? 'json.characters' : Array.isArray(value) ? 'json.items' : 'json.fields';
  const metaParams = { count: (isLongString ? value.length : count).toLocaleString(getLocale()) };
  const content = open ? renderJsonChildren(value, path, { openDepth, openPaths }) : '';
  return `<details class="jt-node${isLongString ? ' jt-long-string' : ''}" data-json-path="${escape(id)}" data-json-loaded="${open ? 'true' : 'false'}"${open ? ' open' : ''}>
    <summary class="jt-summary">${key}<span class="jt-preview">${escape(preview)}</span><span class="jt-count" data-i18n="${metaKey}" data-i18n-params="${escape(JSON.stringify(metaParams))}">${escape(t(metaKey, metaParams))}</span></summary>
    <div class="jt-children">${content}</div>
  </details>`;
}

function renderJsonChildren(value, path, options) {
  if (typeof value === 'string') return `<div class="jt-string-content">${escape(literal(value))}</div>`;
  const entries = Array.isArray(value) ? value.map((child, index) => [index, child]) : Object.entries(value);
  return entries.map(([key, child]) => renderJsonTree(child, { ...options, path: [...path, key] })).join('');
}

// Closed branches are materialized on demand; copy/download use the untouched source value.
export function mountJsonTree(container, value, { openPaths = null } = {}) {
  let generation = 0;
  // A refresh does not materialize descendants of a manually closed branch.
  const remembered = new Set(openPaths);
  if (openPaths) container.innerHTML = renderJsonTree(value, { openPaths });
  const load = (node) => {
    if (node.dataset.jsonLoaded === 'true') return;
    const path = JSON.parse(node.dataset.jsonPath);
    const childValue = jsonValueAtPath(value, path);
    node.querySelector(':scope > .jt-children').innerHTML = renderJsonChildren(childValue, path, { openPaths: remembered });
    node.dataset.jsonLoaded = 'true';
  };
  container.addEventListener('toggle', (event) => {
    if (event.target.matches('.jt-node') && event.target.open) load(event.target);
  }, true);

  const visibleClosedNodes = () => [...container.querySelectorAll('.jt-node:not([open])')].filter((node) => !node.parentElement.closest('.jt-node:not([open])'));
  return {
    snapshot() {
      const paths = new Set(remembered);
      for (const node of container.querySelectorAll('.jt-node')) {
        if (node.open) paths.add(node.dataset.jsonPath);
        else paths.delete(node.dataset.jsonPath);
      }
      return paths;
    },
    collapseAll() {
      generation++;
      remembered.clear();
      for (const node of container.querySelectorAll('.jt-node')) node.open = false;
    },
    expandLevel() {
      generation++;
      for (const node of visibleClosedNodes()) { load(node); node.open = true; }
    },
    async expandAll() {
      const current = ++generation;
      const queue = [...container.querySelectorAll(':scope > .jt-node')];
      for (let index = 0; index < queue.length; index++) {
        if (generation !== current || !container.isConnected) return;
        const node = queue[index];
        load(node);
        node.open = true;
        queue.push(...node.querySelectorAll(':scope > .jt-children > .jt-node'));
        if (index % 100 === 99) await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    },
  };
}
