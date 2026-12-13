import test from 'node:test';
import assert from 'node:assert/strict';
import { capturedAssistantText } from '../public/conversation-output.js';

const event = (id, type, payload, runId = 1) => ({ id, type: `model.response.${type}`, payload, runId });
test('interrupted streams retain actual text, repeated deltas and completed earlier messages', () => {
  const events = [
    event('1', 'delta', { item_id: 'a', delta: 'Hello ' }),
    event('2', 'message', { item_id: 'a', text: 'Hello world' }),
    event('3', 'delta', { item_id: 'b', delta: 'ha' }),
    event('4', 'delta', { item_id: 'b', delta: 'ha' }),
    event('5', 'delta', { item_id: 'other', delta: 'wrong run' }, 2),
    event('6', 'reasoning', { text: 'opaque' }),
  ];
  assert.equal(capturedAssistantText(events, 1), 'Hello world\n\nhaha');
  assert.equal(capturedAssistantText([...events, events[3]], 1), 'Hello world\n\nhaha');
  assert.equal(capturedAssistantText([], 1), '');
});
