import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppServerClient } from './app-server-client.js';
import { nativeThreadIdPattern } from './native-context.js';
import { detectCodexDesktopWorkspaceBlocker } from './terminal-session.js';

const itemTypes = {
  agentMessage: 'agent_message', commandExecution: 'command_execution',
  fileChange: 'file_change', mcpToolCall: 'mcp_tool_call', webSearch: 'web_search',
  collabAgentToolCall: 'collab_tool_call', dynamicToolCall: 'tool_call',
  functionCallOutput: 'function_call_output', imageView: 'image_view',
  contextCompaction: 'context_compaction', plan: 'plan'
};

function viewerItem(item) {
  const type = itemTypes[item?.type];
  if (!type) return null;
  if (type === 'agent_message') return { type, id: item.id, text: item.text, phase: item.phase };
  const { aggregatedOutput, exitCode, ...rest } = item;
  return { ...rest, type, aggregated_output: aggregatedOutput, exit_code: exitCode };
}

const usage = counts => counts && ({
  input_tokens: counts.inputTokens, output_tokens: counts.outputTokens,
  cached_input_tokens: counts.cachedInputTokens, total_tokens: counts.totalTokens
});

// The viewer still serializes submissions. A run is a turn, not the lifetime
// of the process, and a thread can be reused after other threads have run.
export class AppServerSession {
  constructor({ codexBin, defaultCwd, codexHome, version, onOutput, onStatus, onApproval, onDelta }) {
    Object.assign(this, { codexBin, defaultCwd, codexHome, version, onOutput, onStatus, onApproval, onDelta });
    this.threads = new Map();
    this.turnOwners = new Map();
    this.status = { state: 'idle', cwd: defaultCwd, effectiveCwd: defaultCwd, pid: null };
  }

  getStatus() {
    return { codexBin: this.codexBin, transport: 'app-server', platform: process.platform, ...this.status };
  }

  runtime() {
    return { running: Boolean(this.client), pid: this.client?.child.pid ?? null, loaded_threads: this.threads.size };
  }

  runForExchange({ thread_id, turn_id } = {}) {
    if (turn_id && this.turnOwners.has(turn_id)) return this.turnOwners.get(turn_id);
    const active = this.active;
    if (!active || (thread_id && active.threadId && thread_id !== active.threadId)) return 0;
    return active.runId;
  }

  start({ command, cwd, extraEnv, route, runId, threadId, task, model, attachments }) {
    if (this.active) throw new Error('A task is already running.');
    cwd = path.resolve(cwd || this.defaultCwd);
    const blocker = detectCodexDesktopWorkspaceBlocker(cwd);
    if (blocker) throw new Error(blocker);
    const args = ['app-server'];
    for (const [key, url] of Object.entries(route.injected || {})) {
      args.push('-c', key + '=' + JSON.stringify(url));
    }
    const signature = JSON.stringify(args);
    if (this.client && this.signature !== signature) this.close();
    if (!this.client) {
      const env = { ...process.env, ...extraEnv };
      if (this.codexHome) env.CODEX_HOME = this.codexHome;
      const client = new AppServerClient({
        bin: this.codexBin, args, cwd: this.defaultCwd, env, version: this.version,
        onMessage: message => this.receive(message),
        onClose: error => {
          if (this.client !== client) return;
          this.client = null;
          this.threads.clear();
          if (this.active) this.finish(this.active, 'failed', error.message);
        }
      });
      this.client = client;
      this.signature = signature;
    }
    const turn = this.active = {
      runId, threadId, model, cwd, client: this.client, early: [], approvals: new Map(), files: new Map()
    };
    this.status = {
      state: 'running', pid: this.client.child.pid, cwd, effectiveCwd: cwd,
      startedAt: new Date().toISOString(), command, exitCode: null, signal: null, error: null
    };
    this.onStatus(this.getStatus());
    const input = attachments.filter(a => a.kind === 'image').map(a => ({ type: 'localImage', path: a.path }));
    if (task) input.push({ type: 'text', text: task, text_elements: [] });
    this.begin(turn, input).catch(error => this.finish(turn, 'failed', error.message));
    return this.getStatus();
  }

  async begin(turn, input) {
    const { client, cwd } = turn;
    await client.ready;
    if (this.active !== turn) return;
    const existing = this.threads.get(turn.threadId);
    if (existing && existing.cwd !== cwd) throw new Error('The selected thread belongs to a different workspace.');
    let binding = existing;
    let method = null;
    if (!binding) {
      method = turn.threadId ? 'thread/resume' : 'thread/start';
      const params = { cwd, model: turn.model || undefined };
      if (turn.threadId) Object.assign(params, { threadId: turn.threadId, excludeTurns: true });
      const result = await client.request(method, params);
      if (this.active !== turn) return;
      const id = result?.thread?.id;
      if (typeof id !== 'string' || !nativeThreadIdPattern.test(id) || (turn.threadId && id !== turn.threadId)) {
        throw new Error('Codex returned a different or invalid thread ID. The requested session was not replaced.');
      }
      turn.threadId = id;
      binding = { cwd, model: result.model };
      this.threads.set(id, binding);
    }
    const threadId = turn.threadId;
    this.emit(turn, method, { type: 'thread.started', reused: Boolean(existing) });
    if (turn.stopping || this.active !== turn) return this.finish(turn, 'stopped');
    turn.starting = true;
    turn.model ||= binding.model;
    const started = await client.request('turn/start', { threadId, input, cwd, model: turn.model });
    if (this.active !== turn) return;
    this.bindTurn(turn, started?.turn?.id);
    for (const message of turn.early.splice(0)) this.receive(message);
    if (this.active === turn && turn.stopping) this.interrupt(turn);
  }

  bindTurn(turn, id) {
    if (typeof id !== 'string' || !id) throw new Error('Unexpected Codex turn ID.');
    turn.id = id;
    this.turnOwners.set(id, turn.runId);
    if (this.turnOwners.size > 512) this.turnOwners.delete(this.turnOwners.keys().next().value);
    this.emit(turn, 'turn/start', { type: 'turn.started' });
  }

  emit(turn, method, event) {
    const payload = { ...event, thread_id: turn.threadId, turn_id: turn.id, source: 'app-server', method };
    this.onOutput({ stream: 'stdout', data: JSON.stringify(payload) + '\n', timestamp: new Date().toISOString() });
  }

  receive(message) {
    const { method, params: p = {}, id } = message;
    const turn = this.active;
    const turnId = p.turnId || p.turn?.id;
    // readline can deliver an entire turn and thread/closed in the same
    // chunk before the turn/start promise continuation binds its ID.
    if (turn?.starting && !turn.id && p.threadId === turn.threadId &&
        (turnId || method === 'thread/closed' || method === 'serverRequest/resolved')) {
      if (turn.early.length >= 1024) throw new Error('Too many events before turn/start acknowledgement.');
      turn.early.push(message);
      return;
    }
    if (method === 'thread/closed') {
      this.threads.delete(p.threadId);
      if (turn?.starting && turn.threadId === p.threadId) {
        this.finish(turn, 'failed', 'Codex closed the thread before the turn completed.');
      }
      return;
    }
    if (method === 'serverRequest/resolved' && turn && p.threadId === turn.threadId) {
      for (const [token, entry] of turn.approvals) {
        if (entry.id !== p.requestId) continue;
        turn.approvals.delete(token);
        this.onApproval(this.approval());
        break;
      }
      return;
    }
    if (!turn?.id || turn.threadId !== p.threadId || turnId !== turn.id) {
      if (id != null) this.rejectRequest(id);
      return;
    }
    if (id != null) {
      this.requestApproval(turn, message);
    } else if (method === 'item/started' || method === 'item/completed') {
      const item = viewerItem(p.item);
      if (!item) return;
      if (item.type === 'file_change') turn.files.set(item.id, item.changes);
      this.emit(turn, method, { type: method === 'item/started' ? 'item.started' : 'item.completed', item });
    } else if (method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
      if (!turn.reply || turn.reply.itemId !== p.itemId) {
        turn.reply = { runId: turn.runId, itemId: p.itemId, text: '' };
      }
      turn.reply.text += p.delta;
      this.onDelta(turn.runId, p.itemId, p.delta);
    } else if (method === 'thread/tokenUsage/updated' && p.tokenUsage) {
      turn.usage = usage(p.tokenUsage.total);
      const last = usage(p.tokenUsage.last);
      if (last && Number.isFinite(last.total_tokens)) {
        this.emit(turn, method, { type: 'native.context', ...last, used_tokens: last.total_tokens,
          context_window: p.tokenUsage.modelContextWindow, model: turn.model });
      }
    } else if (method === 'turn/completed') {
      const { status, error } = p.turn;
      if (status === 'completed') {
        this.emit(turn, method, { type: 'turn.completed', usage: turn.usage });
        this.finish(turn, 'completed');
      } else if (status === 'interrupted') {
        this.finish(turn, turn.stopping ? 'stopped' : 'interrupted');
      } else {
        this.finish(turn, 'failed', error?.message || 'Codex turn failed.', method);
      }
    }
  }

  rejectRequest(id) {
    this.client?.send({ id, error: { code: -32601, message: 'This request is not supported by Codex Viewer.' } });
  }

  requestApproval(turn, { id, method, params }) {
    if (method !== 'item/commandExecution/requestApproval' && method !== 'item/fileChange/requestApproval') {
      this.rejectRequest(id);
      return;
    }
    if (turn.stopping) return turn.client.send({ id, result: { decision: 'cancel' } });
    const token = randomUUID();
    const details = [
      params.command,
      params.networkApprovalContext && JSON.stringify(params.networkApprovalContext),
      params.grantRoot, JSON.stringify(turn.files.get(params.itemId), null, 2)
    ].filter(Boolean).join('\n');
    if (!details) return turn.client.send({ id, result: { decision: 'decline' } });
    const prompt = { token, runId: turn.runId, method, details, cwd: params.cwd || turn.cwd, reason: params.reason };
    turn.approvals.set(token, { id, prompt });
    this.onApproval(this.approval());
  }

  approval() {
    return this.active?.approvals.values().next().value?.prompt || null;
  }

  decide(token, decision) {
    const turn = this.active;
    const entry = turn?.approvals.get(token);
    if (!entry || !['accept', 'decline'].includes(decision)) return false;
    turn.approvals.delete(token);
    turn.client.send({ id: entry.id, result: { decision } });
    this.onApproval(this.approval());
    return true;
  }

  stop() {
    const turn = this.active;
    if (!turn || turn.stopping) return false;
    turn.stopping = this.status.stopRequested = true;
    if (!turn.starting) {
      this.finish(turn, 'stopped');
      return true;
    }
    for (const { id } of turn.approvals.values()) turn.client.send({ id, result: { decision: 'cancel' } });
    if (turn.approvals.size) this.onApproval(null);
    turn.approvals.clear();
    turn.timer = setTimeout(() => {
      if (this.active === turn) turn.client.fail(new Error('Codex did not confirm the interruption.'));
    }, 10000);
    if (turn.id) this.interrupt(turn);
    return true;
  }

  interrupt(turn) {
    turn.client.request('turn/interrupt', { threadId: turn.threadId, turnId: turn.id }, 10000)
      .catch(error => { if (this.active === turn) turn.client.fail(error); });
  }

  finish(turn, outcome, error = null, method = null) {
    if (this.active !== turn) return;
    clearTimeout(turn.timer);
    this.active = null;
    if (turn.approvals.size) this.onApproval(null);
    if (error) this.emit(turn, method, { type: 'turn.failed', error: { message: error } });
    Object.assign(this.status, {
      state: error ? 'failed' : 'exited', outcome, error,
      exitedAt: new Date().toISOString(), exitCode: error ? 1 : 0
    });
    this.onStatus(this.getStatus());
  }

  close() {
    if (this.active) this.finish(this.active, 'interrupted');
    if (this.client) this.closing = this.client.close();
    return this.closing;
  }
}
