import test from 'node:test';
import assert from 'node:assert/strict';
import { runControlState } from '../public/run-controls.js';

test('running and starting tasks expose an enabled stop action', () => {
  for (const state of [{ startPending: true }, { runnerState: 'running' }]) {
    assert.equal(runControlState(state).action, 'stop');
    assert.equal(runControlState(state).disabled, false);
    assert.equal(runControlState(state).label, '停止');
  }
});

test('duplicate stops are blocked until exit and disconnected controls explain why', () => {
  assert.equal(runControlState({ runnerState: 'running', stopPending: true }).disabled, true);
  assert.equal(runControlState({ runnerState: 'running', stopPending: true }).label, '正在停止');
  assert.equal(runControlState({ runnerState: 'exited', stopPending: true }).action, 'send');
  assert.equal(runControlState({ runnerState: 'exited' }).disabled, false);
  assert.match(runControlState({ connected: false }).title, /重连/);
  assert.equal(runControlState({ connected: false }).disabled, true);
});
