import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConversationPrompt,
  buildStartCommand,
  buildTaskPromptWithAttachments,
  deriveModelTraceEvents,
  parseCodexConfigDefaults,
  resolveRequestedModel
} from '../src/live-server.js';

test('buildStartCommand converts explicit natural-language command into codex exec', () => {
  const command = buildStartCommand(
    {
      command: '写一个java二分类排序算法',
      model: 'gpt-5.3-codex'
    },
    'codex'
  );

  assert.match(command, /^'codex' exec --json -m 'gpt-5\.3-codex'/);
  assert.match(command, /'写一个java二分类排序算法' --skip-git-repo-check$/);
});

test('buildStartCommand keeps explicit shell command', () => {
  assert.equal(buildStartCommand({ command: 'npm test' }, 'codex'), 'npm test');
});

test('buildStartCommand builds task command when task is provided', () => {
  const command = buildStartCommand({ task: 'fix failing test' }, 'codex');
  assert.equal(command, "'codex' exec --json 'fix failing test' --skip-git-repo-check");
});

test('buildStartCommand falls back to system default model', () => {
  const command = buildStartCommand(
    { task: 'say hi' },
    'codex',
    {
      defaultModel: 'gpt-5.4'
    }
  );

  assert.equal(command, "'codex' exec --json -m 'gpt-5.4' 'say hi' --skip-git-repo-check");
});

test('buildConversationPrompt injects compacted and recent turns', () => {
  const prompt = buildConversationPrompt('Continue with the fix', {
    compacted_summary: 'We already narrowed the bug down to websocket buffering.',
    compacted_turn_count: 3,
    turns: [
      {
        user: 'What is failing?',
        assistant: 'The websocket closes before response.completed.',
        tools: [
          {
            kind: 'web_search_call',
            status: 'completed',
            call: '上海天气',
            response: '今天多云，气温 18C。'
          }
        ]
      },
      {
        user: 'How do we fix it?',
        assistant: 'Buffer frames until upstream open.'
      }
    ]
  });

  assert.match(prompt, /Continue this Codex conversation\./);
  assert.match(prompt, /Compacted context from 3 earlier turn\(s\):/);
  assert.match(prompt, /Recent conversation turns:/);
  assert.match(prompt, /Turn 1 user:/);
  assert.match(prompt, /Turn 1 tool chain:/);
  assert.match(prompt, /Tool 1 \(web_search_call\) \[completed\]/);
  assert.match(prompt, /response:\n今天多云，气温 18C。/);
  assert.match(prompt, /New user request:\nContinue with the fix/);
});

test('buildStartCommand includes multi-turn conversation context', () => {
  const command = buildStartCommand(
    {
      task: 'Implement the UI polish',
      conversation: {
        compacted_summary: 'We already landed the proxy trace view.',
        compacted_turn_count: 2,
        turns: [
          {
            user: 'Can you make the request cards clearer?',
            assistant: 'Yes, I grouped request, response, and tool stages by round.'
          }
        ]
      }
    },
    'codex'
  );

  assert.match(command, /Continue this Codex conversation\./);
  assert.match(command, /Compacted context from 2 earlier turn\(s\):/);
  assert.match(command, /Recent conversation turns:/);
  assert.match(command, /Implement the UI polish/);
});

test('buildTaskPromptWithAttachments appends attachment manifest', () => {
  const prompt = buildTaskPromptWithAttachments('inspect this screenshot', [
    {
      id: 'att-1',
      name: '01-screenshot.png',
      original_name: 'screenshot.png',
      kind: 'image',
      path: '/tmp/codex-viewer-inputs/abc/01-screenshot.png',
      size: 2048,
      mime_type: 'image/png'
    }
  ]);

  assert.match(prompt, /Attached local inputs for this request:/);
  assert.match(prompt, /screenshot\.png \(image, image\/png, 2\.0 KB\): \/tmp\/codex-viewer-inputs\/abc\/01-screenshot\.png/);
});

test('buildStartCommand injects attachments into task prompt', () => {
  const command = buildStartCommand(
    {
      task: 'review this image',
      attachments: [
        {
          id: 'att-1',
          name: '01-ui.png',
          original_name: 'ui.png',
          kind: 'image',
          path: '/tmp/codex-viewer-inputs/batch/01-ui.png',
          size: 1280,
          mime_type: 'image/png'
        }
      ]
    },
    'codex'
  );

  assert.match(command, /Attached local inputs for this request:/);
  assert.match(command, /\/tmp\/codex-viewer-inputs\/batch\/01-ui\.png/);
});

test('deriveModelTraceEvents creates model request event from response.create frame', () => {
  let seq = 0;
  const events = deriveModelTraceEvents(
    {
      id: 'network-1-2',
      category: 'network',
      type: 'network.ws.frame',
      direction: 'client_to_server',
      url: 'wss://chatgpt.com/backend-api/codex/responses',
      body_json: {
        type: 'response.create',
        model: 'gpt-5.4',
        input: 'say hi',
        tools: [{ type: 'function' }]
      },
      message_body: {
        model: 'gpt-5.4',
        message_count: 1,
        messages: [{ role: 'user', text: 'say hi' }]
      }
    },
    {
      runId: 1,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].category, 'request');
  assert.equal(events[0].type, 'model.request');
  assert.equal(events[0].payload.model, 'gpt-5.4');
  assert.equal(events[0].payload.tool_count, 1);
  assert.equal(events[0].payload.normalized_messages?.[0]?.role, 'user');
  assert.equal(events[0].payload.normalized_messages?.[0]?.text, 'say hi');
  assert.equal(events[0].payload.raw_input_count, null);
  assert.equal(events[0].payload.normalized_request?.messages?.[0]?.text, 'say hi');
});

test('deriveModelTraceEvents falls back to extractMessageBody when source message body is missing', () => {
  let seq = 0;
  const events = deriveModelTraceEvents(
    {
      id: 'network-1-9',
      category: 'network',
      type: 'network.ws.frame',
      direction: 'client_to_server',
      url: 'wss://chatgpt.com/backend-api/codex/responses',
      body_json: {
        type: 'response.create',
        model: 'gpt-5.4',
        instructions: 'You are Codex.',
        input: []
      },
      message_body: null
    },
    {
      runId: 1,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'model.request');
  assert.equal(events[0].message_body?.messages?.[0]?.role, 'instructions');
  assert.match(events[0].message_body?.messages?.[0]?.text || '', /You are Codex/);
  assert.equal(events[0].payload.raw_input_count, 0);
  assert.equal(events[0].payload.request_phase, 'setup');
  assert.equal(events[0].payload.normalized_request?.messages?.[0]?.role, 'instructions');
});

test('deriveModelTraceEvents annotates continuation requests and inline tool context', () => {
  let seq = 0;
  const events = deriveModelTraceEvents(
    {
      id: 'network-3-4',
      category: 'network',
      type: 'network.ws.frame',
      direction: 'client_to_server',
      url: 'wss://chatgpt.com/backend-api/codex/responses',
      body_json: {
        type: 'response.create',
        model: 'gpt-5.4',
        previous_response_id: 'resp_prev_123',
        input: [
          {
            type: 'function_call_output',
            call_id: 'call_1',
            output: 'Search results: today is sunny.'
          }
        ]
      },
      message_body: null
    },
    {
      runId: 3,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'model.request');
  assert.equal(events[0].payload.previous_response_id, 'resp_prev_123');
  assert.equal(events[0].payload.request_phase, 'continuation');
  assert.equal(events[0].payload.context_mode, 'previous_response_with_inline_tool_context');
  assert.equal(events[0].payload.tool_context_count, 1);
  assert.equal(events[0].payload.input_items?.[0]?.type, 'function_call_output');
  assert.match(events[0].payload.protocol_note || '', /Continuation request/);
});

test('deriveModelTraceEvents creates model completion event from response.completed frame', () => {
  let seq = 0;
  const events = deriveModelTraceEvents(
    {
      id: 'network-1-19',
      category: 'network',
      type: 'network.ws.frame',
      direction: 'server_to_client',
      url: 'wss://chatgpt.com/backend-api/codex/responses',
      usage: {
        input_tokens: 12,
        cached_input_tokens: 4,
        output_tokens: 6
      },
      body_json: {
        type: 'response.completed',
        response: {
          id: 'resp_123',
          model: 'gpt-5.4',
          status: 'completed'
        }
      }
    },
    {
      runId: 1,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].category, 'response');
  assert.equal(events[0].type, 'model.response.completed');
  assert.equal(events[0].payload.response_id, 'resp_123');
  assert.equal(events[0].usage.output_tokens, 6);
});

test('deriveModelTraceEvents creates tool event from web search output item', () => {
  let seq = 0;
  const events = deriveModelTraceEvents(
    {
      id: 'network-2-8',
      category: 'network',
      type: 'network.ws.frame',
      direction: 'server_to_client',
      url: 'wss://chatgpt.com/backend-api/codex/responses',
      body_json: {
        type: 'response.output_item.done',
        response_id: 'resp_456',
        item: {
          id: 'item_ws_1',
          type: 'web_search_call',
          status: 'completed',
          query: '上海天气',
          results: [{ title: '上海天气预报', text: '今天多云，气温 18C。' }]
        }
      }
    },
    {
      runId: 2,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].category, 'tool');
  assert.equal(events[0].type, 'model.tool_call');
  assert.equal(events[0].payload.item_type, 'web_search_call');
});

test('deriveModelTraceEvents creates chat completions request event from http request', () => {
  let seq = 0;
  const events = deriveModelTraceEvents(
    {
      id: 'network-chat-1',
      category: 'network',
      type: 'network.request',
      method: 'POST',
      url: 'https://api.openai.com/v1/chat/completions',
      body_json: {
        model: 'gpt-4.1',
        messages: [
          { role: 'system', content: 'You are helpful.' },
          { role: 'user', content: 'hello' },
          { role: 'tool', content: 'search result payload' }
        ],
        tools: [{ type: 'function', function: { name: 'web_search' } }]
      },
      message_body: {
        model: 'gpt-4.1',
        message_count: 3,
        messages: [
          { role: 'system', text: 'You are helpful.' },
          { role: 'user', text: 'hello' },
          { role: 'tool', text: 'search result payload' }
        ]
      }
    },
    {
      runId: 4,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'model.request');
  assert.equal(events[0].payload.protocol_family, 'chat_completions');
  assert.equal(events[0].payload.transport, 'http');
  assert.equal(events[0].payload.context_mode, 'messages_array_with_tool_context');
  assert.equal(events[0].payload.tool_context_count, 1);
});

test('deriveModelTraceEvents creates chat completions response events from http response body', () => {
  let seq = 0;
  const events = deriveModelTraceEvents(
    {
      id: 'network-chat-2',
      category: 'network',
      type: 'network.response',
      method: 'POST',
      url: 'https://api.openai.com/v1/chat/completions',
      body_json: {
        id: 'chatcmpl_123',
        model: 'gpt-4.1',
        choices: [
          {
            index: 0,
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: 'I will search for that.',
              tool_calls: [
                {
                  id: 'call_123',
                  type: 'function',
                  function: {
                    name: 'web_search',
                    arguments: '{"query":"上海天气"}'
                  }
                }
              ]
            }
          }
        ]
      }
    },
    {
      runId: 5,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(events.some((event) => event.type === 'model.tool_call'), true);
  assert.equal(events.some((event) => event.type === 'model.response.message'), true);
  assert.equal(events.some((event) => event.type === 'model.response.completed'), true);
  assert.equal(events[0].payload.protocol_family, 'chat_completions');
});

test('deriveModelTraceEvents does not synthesize assistant text from chat tool calls', () => {
  let seq = 0;
  const events = deriveModelTraceEvents(
    {
      id: 'network-chat-3',
      category: 'network',
      type: 'network.response',
      method: 'POST',
      url: 'https://api.openai.com/v1/chat/completions',
      body_json: {
        id: 'chatcmpl_456',
        model: 'gpt-4.1',
        choices: [
          {
            index: 0,
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_456',
                  type: 'function',
                  function: {
                    name: 'web_search',
                    arguments: '{"query":"上海天气"}'
                  }
                }
              ]
            }
          }
        ]
      }
    },
    {
      runId: 7,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(events.some((event) => event.type === 'model.tool_call'), true);
  assert.equal(events.some((event) => event.type === 'model.response.message'), false);
  assert.equal(events.some((event) => event.type === 'model.response.completed'), true);
});

test('deriveModelTraceEvents creates responses api events from http request and final response body', () => {
  let seq = 0;
  const requestEvents = deriveModelTraceEvents(
    {
      id: 'network-resp-1',
      category: 'network',
      type: 'network.request',
      method: 'POST',
      url: 'https://api.openai.com/v1/responses',
      body_json: {
        model: 'gpt-5.4',
        previous_response_id: 'resp_prev_http',
        input: [
          {
            type: 'function_call_output',
            call_id: 'call_http_1',
            output: 'tool output payload'
          }
        ]
      },
      message_body: null
    },
    {
      runId: 6,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(requestEvents.length, 1);
  assert.equal(requestEvents[0].payload.protocol_family, 'responses_api');
  assert.equal(requestEvents[0].payload.transport, 'http');
  assert.equal(requestEvents[0].payload.request_phase, 'continuation');

  const responseEvents = deriveModelTraceEvents(
    {
      id: 'network-resp-2',
      category: 'network',
      type: 'network.response',
      method: 'POST',
      url: 'https://api.openai.com/v1/responses',
      body_json: {
        id: 'resp_http_1',
        model: 'gpt-5.4',
        status: 'completed',
        output: [
          {
            id: 'msg_1',
            type: 'message',
            content: [{ type: 'output_text', text: 'hello from responses api' }]
          }
        ]
      }
    },
    {
      runId: 6,
      nextSeq: () => {
        seq += 1;
        return seq;
      }
    }
  );

  assert.equal(responseEvents.some((event) => event.type === 'model.response.message'), true);
  assert.equal(responseEvents.some((event) => event.type === 'model.response.completed'), true);
});

test('parseCodexConfigDefaults extracts top-level model defaults', () => {
  const defaults = parseCodexConfigDefaults(`
model = "gpt-5.4"
model_reasoning_effort = "xhigh"

[notice.model_migrations]
"gpt-5.3-codex" = "gpt-5.4"
`);

  assert.deepEqual(defaults, {
    model: 'gpt-5.4',
    model_reasoning_effort: 'xhigh'
  });
});

test('resolveRequestedModel prefers explicit model and falls back to default', () => {
  assert.equal(resolveRequestedModel('gpt-5.4-mini', 'gpt-5.4'), 'gpt-5.4-mini');
  assert.equal(resolveRequestedModel('', 'gpt-5.4'), 'gpt-5.4');
  assert.equal(resolveRequestedModel(null, ''), '');
});
