#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { Command } from 'commander';
import { analyzeRecords } from '../src/core/analyze.js';
import { loadRawEvents } from '../src/core/load-events.js';
import { startServer } from '../src/server.js';

function resolveInput(value) {
  if (!value) {
    return process.cwd();
  }
  return path.resolve(value);
}

function formatDuration(ms) {
  if (ms == null) {
    return 'n/a';
  }

  if (ms < 1000) {
    return `${ms}ms`;
  }

  const seconds = Math.round(ms / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remain = seconds % 60;
  return `${minutes}m ${remain}s`;
}

function printSummaryBlock(summary, inputPath, files) {
  const counts = Object.entries(summary.categoryCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([key, value]) => `${key}:${value}`)
    .join(' | ');

  console.log(`Input: ${inputPath}`);
  console.log(`Files: ${files.length}`);
  console.log(`Events: ${summary.totalEvents}`);
  console.log(`Duration: ${formatDuration(summary.range.durationMs)}`);
  console.log(`Tokens: in=${summary.tokens.input} out=${summary.tokens.output} total=${summary.tokens.total}`);
  console.log(`Categories: ${counts || 'n/a'}`);

  if (summary.insights.models.length) {
    console.log(`Models: ${summary.insights.models.join(', ')}`);
  }

  if (summary.insights.tools.length) {
    console.log(`Tools: ${summary.insights.tools.join(', ')}`);
  }

  if (summary.insights.skills.length) {
    console.log(`Skills: ${summary.insights.skills.join(', ')}`);
  }
}

const program = new Command();

program
  .name('codex-viewer')
  .description('Visualize Codex execution traces from JSON/JSONL event logs')
  .version('0.1.0');

program
  .command('analyze')
  .argument('[input]', 'input trace file or folder (default: current directory)')
  .option('--json', 'print machine-readable JSON summary')
  .option('-o, --output <file>', 'write summary JSON to a file')
  .action(async (input, options) => {
    const inputPath = resolveInput(input);
    const loaded = await loadRawEvents(inputPath);
    const analyzed = analyzeRecords(loaded.records);

    const payload = {
      inputPath,
      files: loaded.files,
      loadedAt: new Date().toISOString(),
      summary: analyzed.summary
    };

    if (options.output) {
      const outputPath = path.resolve(options.output);
      await fs.writeFile(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      console.log(`Wrote summary to ${outputPath}`);
    }

    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }

    printSummaryBlock(analyzed.summary, inputPath, loaded.files);
  });

program
  .command('serve')
  .argument('[input]', 'input trace file or folder (default: current directory)')
  .option('-p, --port <port>', 'server port', '3789')
  .option('-H, --host <host>', 'server host', '127.0.0.1')
  .action(async (input, options) => {
    const inputPath = resolveInput(input);
    const port = Number.parseInt(options.port, 10);
    const host = String(options.host || '127.0.0.1');

    if (!Number.isFinite(port) || port <= 0) {
      throw new Error(`Invalid port: ${options.port}`);
    }

    const result = await startServer({ inputPath, host, port });
    printSummaryBlock(result.state.summary, inputPath, result.state.files);
    console.log(`Viewer: http://${host}:${port}`);
    console.log('Reload trace data: POST /api/reload');

    await new Promise((resolve) => {
      let closed = false;

      function shutdown() {
        if (closed) {
          return;
        }
        closed = true;
        result.server.close(() => resolve());
      }

      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    });
  });

program.parseAsync(process.argv).catch((error) => {
  console.error(`codex-viewer error: ${error.message}`);
  process.exitCode = 1;
});
