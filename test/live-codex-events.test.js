import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accumulateCodexStats,
  createCodexEventParser,
  defaultCodexStats,
  normalizeCodexEvent
} from '../src/live/codex-events.js';

test('normalizeCodexEvent tags tool and usage events', () => {
  const toolEvent = normalizeCodexEvent({
    payload: {
      type: 'item.completed',
      item: { type: 'command_execution', status: 'completed' }
    },
    raw: '{}',
    stream: 'stdout',
    runId: 3,
    seq: 9
  });

  const usageEvent = normalizeCodexEvent({
    payload: {
      type: 'turn.completed',
      usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 4 }
    },
    raw: '{}',
    stream: 'stdout',
    runId: 3,
    seq: 10
  });

  assert.equal(toolEvent.category, 'tool');
  assert.equal(usageEvent.category, 'usage');
  assert.equal(usageEvent.usage.input_tokens, 10);
});

test('normalizeCodexEvent treats web_search_call as tool', () => {
  const toolEvent = normalizeCodexEvent({
    payload: {
      type: 'item.completed',
      item: { type: 'web_search_call', status: 'completed', query: '上海天气' }
    },
    raw: '{}',
    stream: 'stdout',
    runId: 7,
    seq: 3
  });

  assert.equal(toolEvent.category, 'tool');
  assert.match(toolEvent.summary, /web_search_call/);
});

test('createCodexEventParser parses newline-delimited JSON events', () => {
  const events = [];
  const parser = createCodexEventParser({
    runId: 1,
    onEvent(event) {
      events.push(event);
    }
  });

  const chunkA = '{"type":"turn.started"}\n{"type":"item.completed","item":{"type":"agent_message","text":"Hi"}}';
  const chunkB = '\n{"type":"turn.completed","usage":{"input_tokens":20,"output_tokens":7}}\n';

  parser.feed(chunkA, 'stdout');
  parser.feed(chunkB, 'stdout');
  parser.flush();

  assert.equal(events.length, 3);
  assert.equal(events[0].category, 'request');
  assert.equal(events[1].category, 'response');
  assert.equal(events[2].category, 'usage');
});

test('accumulateCodexStats increments token and counters', () => {
  let stats = defaultCodexStats();

  stats = accumulateCodexStats(stats, {
    category: 'request',
    type: 'turn.started'
  });
  stats = accumulateCodexStats(stats, {
    category: 'tool',
    type: 'item.completed'
  });
  stats = accumulateCodexStats(stats, {
    category: 'network',
    type: 'network.request'
  });
  stats = accumulateCodexStats(stats, {
    category: 'network',
    type: 'network.response'
  });
  stats = accumulateCodexStats(stats, {
    category: 'network',
    type: 'network.ws.frame'
  });
  stats = accumulateCodexStats(stats, {
    category: 'usage',
    type: 'turn.completed',
    usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 15 }
  });

  assert.equal(stats.request_count, 1);
  assert.equal(stats.tool_call_count, 1);
  assert.equal(stats.network_count, 3);
  assert.equal(stats.network_request_count, 1);
  assert.equal(stats.network_response_count, 1);
  assert.equal(stats.network_ws_count, 1);
  assert.equal(stats.input_tokens, 100);
  assert.equal(stats.cached_input_tokens, 80);
  assert.equal(stats.output_tokens, 15);
});
