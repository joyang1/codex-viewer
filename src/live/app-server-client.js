import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// One JSON-RPC connection for the lifetime of the child. Never retry a
// submitted RPC after a broken pipe: the turn may already have started.
export class AppServerClient {
  constructor({ bin, args, cwd, env, version, onMessage, onClose }) {
    this.nextId = 0;
    this.pending = new Map();
    this.stderr = '';
    const child = this.child = spawn(bin, args, {
      cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    this.closed = new Promise(resolve => {
      child.once('close', (code, signal) => {
        this.fail(new Error(this.stderr.trim().slice(-700) || `Codex app-server exited (${signal || code}).`));
        resolve();
      });
    });
    this.onClose = onClose;
    child.on('error', error => this.fail(error));
    child.stdin.on('error', error => this.fail(error));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', text => { this.stderr = (this.stderr + text).slice(-4096); });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('error', error => this.fail(error));
    lines.on('line', line => {
      if (this.error || !line.trim()) return;
      try {
        const message = JSON.parse(line);
        if (message.method) {
          onMessage(message);
          return;
        }
        const rpc = this.pending.get(message.id);
        if (!rpc) return;
        this.pending.delete(message.id);
        clearTimeout(rpc.timer);
        if (message.error) rpc.reject(new Error(`${rpc.method}: ${message.error.message || 'RPC failed'}`));
        else rpc.resolve(message.result);
      } catch (error) {
        this.fail(new Error('Codex app-server protocol error: ' + error.message.slice(0, 180)));
      }
    });
    this.ready = this.request('initialize', {
      clientInfo: { name: 'codex_viewer', title: 'Codex Viewer', version }
    }).then(() => this.send({ method: 'initialized', params: {} }));
  }

  send(message) {
    if (this.error) return;
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method, params, timeout = 30000) {
    if (this.error) return Promise.reject(this.error);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error(`Codex app-server timed out: ${method}`)), timeout);
      this.pending.set(id, { method, resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  fail(error) {
    if (this.error) return;
    this.error = error;
    for (const rpc of this.pending.values()) {
      clearTimeout(rpc.timer);
      rpc.reject(error);
    }
    this.pending.clear();
    this.onClose(error);
    if (this.child.exitCode == null && !this.child.signalCode) {
      this.child.stdin.end();
      const term = setTimeout(() => this.child.kill('SIGTERM'), 1000);
      const kill = setTimeout(() => this.child.kill('SIGKILL'), 4000);
      this.closed.then(() => { clearTimeout(term); clearTimeout(kill); });
    }
  }

  close() {
    this.fail(new Error('Codex app-server closed.'));
    return this.closed;
  }
}
