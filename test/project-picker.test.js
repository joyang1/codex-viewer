import test from 'node:test';
import assert from 'node:assert/strict';
import { parentDirectoryPath, renderDirectoryEntries } from '../public/project-picker.js';

test('parent navigation respects POSIX, drive and UNC roots', () => {
  assert.equal(parentDirectoryPath('/Users/example/project/'), '/Users/example');
  assert.equal(parentDirectoryPath('/Users'), '/');
  assert.equal(parentDirectoryPath('/'), null);
  assert.equal(parentDirectoryPath('C:\\Users\\example'), 'C:/Users');
  assert.equal(parentDirectoryPath('C:/Users'), 'C:/');
  assert.equal(parentDirectoryPath('C:\\'), null);
  assert.equal(parentDirectoryPath('\\\\server\\share\\project'), '//server/share');
  assert.equal(parentDirectoryPath('\\\\server\\share'), null);
});

test('folders can be opened but files cannot be chosen as working directories', () => {
  const html = renderDirectoryEntries([{ name: 'src', path: '/project/src', type: 'directory' }, { name: 'app.js', path: '/project/app.js', type: 'file' }]);
  assert.match(html, /data-project-folder="\/project\/src"/);
  assert.ok(!html.includes('data-project-folder="/project/app.js"'));
  assert.match(html, /file-tree-icon-code/);
  assert.match(html, /文件不能作为工作目录/);
});

test('directory search stays local, handles empty folders and escapes untrusted paths', () => {
  const entries = [{ name: 'Source', path: '/Source', type: 'directory' }, { name: '"><img src=x onerror=alert(1)>', path: '/"bad', type: 'file' }];
  assert.match(renderDirectoryEntries(entries, 'SOURCE'), /Source/);
  assert.ok(!renderDirectoryEntries(entries, 'SOURCE').includes('&lt;img'));
  assert.match(renderDirectoryEntries(entries, 'missing'), /没有匹配项/);
  assert.match(renderDirectoryEntries([]), /文件夹是空的/);
  const html = renderDirectoryEntries(entries);
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img/);
  assert.ok(!html.includes('title="/"bad'));
});
