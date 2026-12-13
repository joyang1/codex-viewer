import test from 'node:test';
import assert from 'node:assert/strict';
import { renderFileTree, fileTreeIcon, fileTreeToggleState } from '../public/file-tree.js';

const entries = new Map([
  ['', [{ name: 'src', relative: 'src', type: 'directory' }, { name: 'README.md', relative: 'README.md', type: 'file' }]],
  ['src', [{ name: 'app.js', relative: 'src/app.js', type: 'file' }]],
]);

test('root is open by default and directory entries have distinct icons and disclosure state', () => {
  const html = renderFileTree({ root: '/home/developer/project', entries });
  assert.match(html, /workspace-tree-root-entry/);
  assert.match(html, /data-workspace-relative=""[^>]+aria-expanded="true"/);
  assert.match(html, /data-workspace-relative="src"[^>]+aria-expanded="false"/);
  assert.match(html, /file-tree-icon-folder-open/);
  assert.match(html, /file-tree-icon-folder"/);
  assert.match(html, /file-tree-icon-file/);
  assert.ok(!html.includes('src/app.js'));
  assert.ok(!html.includes('/home/developer/'));
});

test('expanded folders contain nested lists and exactly one selected item', () => {
  const html = renderFileTree({ root: '/project', entries, expanded: new Set(['', 'src']), selected: 'src/app.js' });
  assert.match(html, /workspace-tree-children/);
  assert.match(html, /aria-label="文件：src\/app.js"/);
  assert.equal((html.match(/aria-current="true"/g) || []).length, 1);
  assert.equal((html.match(/is-selected/g) || []).length, 1);
  assert.match(html, /file-tree-icon-code/);
});

test('empty, loading and failed directories have distinct feedback with a retry action', () => {
  assert.match(renderFileTree({ root: '/project', entries: new Map([['', []]]) }), /空目录/);
  assert.match(renderFileTree({ root: '/project', loading: new Set(['']) }), /正在读取目录/);
  const html = renderFileTree({ root: '/project', errors: new Map([['', 'Permission denied']]) });
  assert.match(html, /无法读取此目录/);
  assert.match(html, /data-workspace-retry=""/);
  assert.ok(!html.includes('空目录'));
  assert.match(renderFileTree(), /请先选择项目目录/);
});

test('untrusted filenames and errors cannot inject markup or attributes', () => {
  const name = '"><img src=x onerror=alert(1)>';
  const html = renderFileTree({ root: '/project', entries: new Map([['', [{ name, relative: name, type: 'file' }]]]) });
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img/);
  assert.ok(!renderFileTree({ root: '/project', errors: new Map([['', name]]) }).includes('<img'));
});

test('truncated listings are labeled instead of implying every file is shown', () => {
  assert.match(renderFileTree({ root: '/project', entries, truncated: new Set(['']) }), /仅显示前 300 项/);
  assert.ok(!renderFileTree({ root: '/project', entries }).includes('仅显示前'));
});

test('icons distinguish source, image and ordinary files without external resources', () => {
  assert.match(fileTreeIcon('main.tsx'), /file-tree-icon-code/);
  assert.match(fileTreeIcon('photo.PNG'), /file-tree-icon-image/);
  assert.match(fileTreeIcon('README.md'), /file-tree-icon-file/);
  assert.match(fileTreeIcon('src', 'directory', true), /file-tree-icon-folder-open/);
  assert.match(fileTreeIcon('src', 'directory'), /aria-hidden="true"/);
});

test('directory toggle collapses the root even with no open children and then reopens it', () => {
  for (const expanded of [new Set(['']), new Set(['', 'src', 'src/live'])]) {
    const original = [...expanded];
    const collapse = fileTreeToggleState(expanded);
    assert.equal(collapse.label, '收起目录');
    assert.equal(collapse.open, true);
    assert.equal(collapse.nextExpanded.size, 0);
    assert.deepEqual([...expanded], original);
    const reopen = fileTreeToggleState(collapse.nextExpanded);
    assert.equal(reopen.label, '展开目录');
    assert.equal(reopen.open, false);
    assert.deepEqual([...reopen.nextExpanded], ['']);
    assert.notEqual(reopen.icon, collapse.icon);
  }
});

test('directory toggle follows the visible root when closed descendants retain expansion state', () => {
  const action = fileTreeToggleState(new Set(['src']));
  assert.equal(action.label, '展开目录');
  assert.deepEqual([...action.nextExpanded], ['']);
});
