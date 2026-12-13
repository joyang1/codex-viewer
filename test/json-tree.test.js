import test from 'node:test';
import assert from 'node:assert/strict';
import { renderJsonTree, jsonValueAtPath } from '../public/json-tree.js';

test('JSON tree opens the root, leaves nested content lazy and counts entries', () => {
  const html = renderJsonTree({ input: [{ text: 'nested secret' }], flag: true });
  assert.match(html, /data-json-path="\[\]" data-json-loaded="true" open/);
  assert.match(html, /data-json-loaded="false"/);
  assert.ok(!html.includes('nested secret'));
  assert.match(html, /2 个字段/);
  assert.match(html, /1 项/);
  assert.match(html, /jt-boolean">true/);
});

test('long strings fold without treating JSON inside a string as an object', () => {
  const value = JSON.stringify({ text: 'x'.repeat(1000) });
  const html = renderJsonTree(value);
  assert.match(html, /jt-long-string/);
  assert.ok(!html.includes('x'.repeat(1000)));
  assert.ok(!html.includes(' open'));
  const expanded = renderJsonTree(value, { openPaths: new Set(['[]']) });
  assert.match(expanded, /jt-string-content/);
  assert.ok(expanded.includes('x'.repeat(1000)));
});

test('primitive roots, empty collections and array indices preserve their types', () => {
  for (const value of [null, false, 0, '', [], {}]) assert.match(renderJsonTree(value), /jt-line/);
  assert.match(renderJsonTree(['text']), /aria-label="索引 0"/);
  assert.match(renderJsonTree({ '': 'empty key' }), /&quot;&quot;/);
});

test('keys, paths and values cannot inject HTML or access inherited properties', () => {
  const value = JSON.parse('{"__proto__":{"text":"safe"},"a/b~c":"<img src=x onerror=alert(1)>"}');
  const html = renderJsonTree(value, { openDepth: 2 });
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img/);
  assert.equal(jsonValueAtPath(value, ['__proto__', 'text']), 'safe');
  assert.equal(jsonValueAtPath(value, ['constructor']), undefined);
  assert.equal(jsonValueAtPath(value, ['a/b~c']), value['a/b~c']);
});

test('explicit expansion state overrides defaults without mutating the source', () => {
  const value = { input: [{ text: 'Deep text' }] };
  const before = JSON.stringify(value);
  const openPaths = new Set(['[]', '["input"]', '["input",0]']);
  assert.match(renderJsonTree(value, { openPaths }), /Deep text/);
  assert.ok(!renderJsonTree(value, { openPaths: new Set() }).includes('Deep text'));
  assert.equal(JSON.stringify(value), before);
});
