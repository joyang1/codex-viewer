import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { startServer, storeAttachments, assertReadableAttachments } from '../src/live-server.js';

function pdfFixture(padding = 0) {
  const stream = `%${' '.repeat(padding)}\nBT /F1 16 Tf 40 100 Td (PDF_UPLOAD_CHECK_42) Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let data = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(data.length); data += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const start = data.length;
  data += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(data);
}

test('PDF storage preserves bytes, extensions, type and private permissions', async (t) => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-pdf-store-'));
  t.after(() => fs.rm(rootDir, { recursive: true, force: true }));
  const pdf = pdfFixture();
  const files = ['中文文件.pdf', `${'long-name'.repeat(40)}.pdf`, '../../outside.pdf'].map((name) => ({ name, type: '', kind: 'image', content_base64: pdf.toString('base64') }));
  const stored = await storeAttachments(files, { rootDir });
  for (const file of stored) {
    assert.match(file.name, /\.pdf$/);
    assert.ok(file.name.length <= 140);
    assert.ok(file.path.startsWith(`${rootDir}${path.sep}`));
    assert.equal(file.kind, 'file');
    assert.equal(file.mime_type, 'application/pdf');
    assert.equal(file.delivery, 'local-path');
    assert.deepEqual(await fs.readFile(file.path), pdf);
    if (process.platform !== 'win32') assert.equal((await fs.stat(file.path)).mode & 0o777, 0o600);
  }
  assert.equal(stored[0].name, '01-attachment.pdf');
  assertReadableAttachments(stored);
  await fs.unlink(stored[0].path);
  assert.throws(() => assertReadableAttachments(stored), /任务未发送/);
  assert.throws(() => assertReadableAttachments([{ path: rootDir }]), /不可读/);
  assert.throws(() => assertReadableAttachments([{}]), /不可读/);
});

test('invalid PDF, malformed base64 and oversized batches fail before creating files', async (t) => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-pdf-reject-'));
  t.after(() => fs.rm(rootDir, { recursive: true, force: true }));
  await assert.rejects(storeAttachments([{ name: 'broken.pdf', content_base64: Buffer.from('not PDF').toString('base64') }], { rootDir }), /PDF/);
  await assert.rejects(storeAttachments([{ content_base64: 'not-base64' }], { rootDir }), /编码/);
  await assert.rejects(storeAttachments([{ content_base64: Buffer.alloc(20 * 1024 * 1024 + 1).toString('base64') }], { rootDir }), /20 MB/);
  await assert.rejects(storeAttachments(Array(21).fill({}), { rootDir }), /20 个/);
  assert.deepEqual(await fs.readdir(rootDir), []);
});

test('4.3 MB PDF uploads through HTTP and reaches the native runner as readable unchanged bytes', { timeout: 20000 }, async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-pdf-http-'));
  const bin = path.join(cwd, 'codex');
  await fs.writeFile(bin, `#!/usr/bin/env node
const fs = require('node:fs');
const emit = e => console.log(JSON.stringify(e));
require('node:readline').createInterface({input:process.stdin}).on('line', s => {
const { method, id, params } = JSON.parse(s);
const threadId = 'abcd1234-1234-1234-1234-123456789abc';
if (method === 'initialize') return emit({id, result:{}});
if (method === 'thread/start') return emit({id, result:{thread:{id:threadId}}});
if (method !== 'turn/start') return;
const prompt = params.input.find(x => x.type === 'text').text;
const file = prompt.split('\\n').find(line => line.startsWith('- '))?.split('): ').slice(1).join('): ');
const data = fs.readFileSync(file);
const turnId = 'turn-pdf';
emit({id,result:{turn:{id:turnId}}});
emit({method:'item/completed',params:{threadId,turnId,item:{type:'commandExecution',id:'read',command:'read',
  aggregatedOutput:JSON.stringify({bytes:data.length,marker:data.includes(Buffer.from('PDF_UPLOAD_CHECK_42')),types:params.input.map(x=>x.type)})}}});
emit({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}});
});
`, { mode: 0o700 });
  const app = await startServer({ port: 0, options: { proxy: false, codexBin: bin, workdir: cwd, attachmentDir: path.join(cwd, 'inputs') } });
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws/terminal');
  t.after(async () => { ws.terminate(); app.stopRunner(); app.closeSockets(); await app.stopProxy(); await new Promise((resolve) => app.server.close(resolve)); await fs.rm(cwd, { recursive: true, force: true }); });
  await once(ws, 'open');
  const pdf = pdfFixture(4499000);
  const response = await fetch(`${url}/api/attachments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files: [{ name: '中文文档.pdf', type: 'application/pdf', content_base64: pdf.toString('base64') }] }) });
  assert.equal(response.status, 200);
  const { attachments } = await response.json();
  assert.deepEqual(await fs.readFile(attachments[0].path), pdf);
  const wait = (predicate) => new Promise((resolve) => {
    const listener = (data) => { const msg = JSON.parse(String(data)); if (predicate(msg)) { ws.off('message', listener); resolve(msg); } };
    ws.on('message', listener);
  });
  const done = wait((msg) => msg.type === 'status' && msg.status.state === 'exited');
  ws.send(JSON.stringify({ type: 'start', task: 'Read the attached PDF', attachments, cwd }));
  await done;
  const snapshot = await fetch(`${url}/api/snapshot`).then((res) => res.json());
  const result = JSON.parse(snapshot.events.find(event => event.type === 'item.completed').item.aggregated_output);
  assert.equal(result?.bytes, pdf.length);
  assert.equal(result.marker, true);
  assert.deepEqual(result.types, ['text']);
  await fs.unlink(attachments[0].path);
  const rejected = wait((msg) => msg.type === 'error');
  ws.send(JSON.stringify({ type: 'start', task: 'Do not send without the PDF', attachments, cwd }));
  assert.match((await rejected).message, /任务未发送/);
  assert.equal((await fetch(`${url}/api/status`).then((res) => res.json())).runId, snapshot.runId);
});
