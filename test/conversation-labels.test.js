import test from 'node:test';
import assert from 'node:assert/strict';
import { renderRoleLabel, renderModelLabel } from '../public/conversation-labels.js';

test('user has only an accessible icon and assistant shows its own model', () => {
  assert.match(renderRoleLabel('user'), /<svg[^>]+aria-hidden="true"/);
  assert.match(renderRoleLabel('user'), /role="img" aria-label="用户"/);
  assert.ok(!renderRoleLabel('user').includes('>user<'));
  assert.match(renderRoleLabel('assistant', 'local-model'), /message-icon-codex/);
  assert.match(renderRoleLabel('assistant', 'local-model'), /class="model-label-text">local-model/);
  assert.ok(!renderRoleLabel('assistant', 'local-model').includes('>assistant<'));
  assert.match(renderModelLabel('local-model'), /<svg[^>]+aria-hidden="true"/);
  assert.match(renderModelLabel('local-model'), /class="model-label-text">local-model/);
});

test('model names and role text cannot inject markup or attributes', () => {
  const hostile = '"><img src=x onerror=alert(1)>';
  for (const html of [renderRoleLabel(hostile), renderRoleLabel('assistant', hostile), renderModelLabel(hostile)]) {
    assert.ok(!html.includes('<img'));
    assert.match(html, /&lt;img/);
    assert.ok(!html.includes('title=""><'));
  }
});

test('missing models do not create empty icon labels and long names remain intact', () => {
  assert.equal(renderModelLabel(null), '');
  assert.equal(renderModelLabel('  '), '');
  const model = 'local-model-'.repeat(100);
  assert.ok(renderModelLabel(model).includes(`<span class="model-label-text">${model}</span>`));
  assert.equal(renderRoleLabel('tool'), '<span>tool</span>');
  assert.match(renderRoleLabel('assistant'), /模型未记录/);
  assert.ok(renderRoleLabel('assistant', model).includes(`title="${model}"`));
});
