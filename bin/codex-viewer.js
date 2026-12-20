#!/usr/bin/env node

import process from 'node:process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Command } from 'commander';
import { startServer } from '../src/live-server.js';
import { DEFAULT_MAX_BODY_BYTES, DEFAULT_MAX_WS_BYTES, DEFAULT_MAX_JSON_BYTES } from '../src/live/proxy/constants.js';

const { version } = createRequire(import.meta.url)('../package.json');
const program = new Command();

program
  .name('codex-viewer')
  .description('Direct-proxy web viewer for Codex CLI')
  .version(version);

program
  .option('-p, --port <port>', 'server port', '3789')
  .option('-H, --host <host>', 'server host', '127.0.0.1')
  .option('--codex-bin <path>', 'codex executable path (default: app runtime when available, otherwise PATH)')
  .option('--runner <mode>', 'web workspace runner: app-server (persistent) or exec (compatibility)', 'app-server')
  .option('--max-events <n>', 'soft event budget (context prioritized until the byte cap)', '3000')
  .option('--max-capture-mb <n>', 'retained event budget in MiB (oldest first)', '256')
  .option('--response-timeout-ms <ms>', 'upstream response inactivity timeout', '180000')
  .option('--capture-file <path>', 'private capture checkpoint (default: .codex-viewer/capture-<port>.json)')
  .option('--no-persist-capture', 'keep capture in memory only; do not save or restore it')
  .option('--proxy-port <port>', 'direct proxy listen port (0 = random free port)', '0')
  .option('--proxy-max-body <bytes>', 'max captured body bytes per request/response', String(DEFAULT_MAX_BODY_BYTES))
  .option('--proxy-max-ws <bytes>', 'max captured websocket frame bytes', String(DEFAULT_MAX_WS_BYTES))
  .option('--proxy-max-json <bytes>', 'max parsed json bytes per payload', String(DEFAULT_MAX_JSON_BYTES))
  .option('-C, --cd <dir>', 'default working directory')
  .action(async (options) => {
    const port = Number.parseInt(options.port, 10);
    if (!Number.isFinite(port) || port <= 0) {
      throw new Error(`Invalid port: ${options.port}`);
    }

    const host = String(options.host || '127.0.0.1');
    const workdir = options.cd ? path.resolve(String(options.cd)) : process.cwd();
    const maxEvents = Number.parseInt(String(options.maxEvents || '3000'), 10);
    if (!Number.isFinite(maxEvents) || maxEvents < 100) {
      throw new Error(`Invalid max-events: ${options.maxEvents}`);
    }

    const maxCaptureBytes = Number(options.maxCaptureMb) * 1024 * 1024;
    const responseTimeoutMs = Number(options.responseTimeoutMs);
    if (!Number.isSafeInteger(maxCaptureBytes) || maxCaptureBytes < 1048576 || maxCaptureBytes > 384*1024*1024) throw new Error('max-capture-mb must be between 1 and 384');
    if (!Number.isSafeInteger(responseTimeoutMs) || responseTimeoutMs < 1000 || responseTimeoutMs > 2147483647) throw new Error('Invalid response-timeout-ms');
    const proxyPort = Number.parseInt(String(options.proxyPort || '0'), 10);
    if (!Number.isFinite(proxyPort) || proxyPort < 0) {
      throw new Error(`Invalid proxy-port: ${options.proxyPort}`);
    }

    const proxyMaxBodyBytes = Number.parseInt(String(options.proxyMaxBody || DEFAULT_MAX_BODY_BYTES), 10);
    if (!Number.isFinite(proxyMaxBodyBytes) || proxyMaxBodyBytes < 4096) {
      throw new Error(`Invalid proxy-max-body: ${options.proxyMaxBody}`);
    }

    const proxyMaxWsBytes = Number.parseInt(String(options.proxyMaxWs || DEFAULT_MAX_WS_BYTES), 10);
    if (!Number.isFinite(proxyMaxWsBytes) || proxyMaxWsBytes < 1024) {
      throw new Error(`Invalid proxy-max-ws: ${options.proxyMaxWs}`);
    }

    const proxyMaxJsonBytes = Number.parseInt(String(options.proxyMaxJson || DEFAULT_MAX_JSON_BYTES), 10);
    if (!Number.isFinite(proxyMaxJsonBytes) || proxyMaxJsonBytes < 1024) {
      throw new Error(`Invalid proxy-max-json: ${options.proxyMaxJson}`);
    }

    const service = await startServer({
      host,
      port,
      options: {
        codexBin: options.codexBin,
        runner: options.runner,
        workdir,
        maxEvents, maxCaptureBytes, responseTimeoutMs,
        captureFile: options.persistCapture === false ? null : path.resolve(options.captureFile || path.join(workdir, '.codex-viewer', `capture-${port}.json`)),
        proxy: true,
        proxyPort,
        proxyMaxBodyBytes,
        proxyMaxWsBytes,
        proxyMaxJsonBytes
      }
    });

    console.log(`codex-viewer: http://${host}:${port}`);

    await new Promise((resolve) => {
      let closed = false;

      async function shutdown() {
        if (closed) {
          return;
        }

        closed = true;
        service.stopRunner();
        service.closeSockets();
        await service.stopProxy?.();
        if (await service.flushCapture?.() === false) console.error('Failed to checkpoint capture; export the in-memory snapshot before closing.');
        service.server.close(() => resolve());
      }

      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    });
  });

program.parseAsync(process.argv).catch((error) => {
  console.error(`codex-viewer error: ${error.message}`);
  process.exitCode = 1;
});
