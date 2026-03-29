import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeRecords, filterEvents } from './core/analyze.js';
import { startLiveRunner } from './live/runner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '..', 'public');

export async function startLiveServer({ host = '127.0.0.1', port = 3789, runnerOptions = {} }) {
  const app = express();

  const records = [];
  let analysis = analyzeRecords(records);
  const maxEvents = Number.isFinite(runnerOptions.maxEvents)
    ? Math.max(100, Number(runnerOptions.maxEvents))
    : 5000;

  function recalculate() {
    analysis = analyzeRecords(records);
  }

  const runner = startLiveRunner({
    ...runnerOptions,
    onRecord(record) {
      records.push(record);
      if (records.length > maxEvents) {
        records.splice(0, records.length - maxEvents);
      }
      recalculate();
    },
    onStatus() {}
  });

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'live', status: runner.getStatus() });
  });

  app.get('/api/summary', (_req, res) => {
    res.json({
      mode: 'live',
      inputPath: 'live:codex-exec-json-stream',
      files: ['live:stdout', 'live:stderr'],
      loadedAt: new Date().toISOString(),
      summary: analysis.summary,
      live: {
        command: runner.command,
        status: runner.getStatus()
      }
    });
  });

  app.get('/api/events', (req, res) => {
    res.json(filterEvents(analysis.events, req.query));
  });

  app.get('/api/events/:id', (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    const event = analysis.events.find((item) => item.id === id);

    if (!event) {
      res.status(404).json({ error: `Event ${req.params.id} not found` });
      return;
    }

    res.json(event);
  });

  app.get('/api/live/status', (_req, res) => {
    res.json({
      status: runner.getStatus(),
      command: runner.command,
      bufferSize: records.length,
      maxEvents
    });
  });

  app.post('/api/live/stop', (_req, res) => {
    const stopped = runner.stop();
    res.json({ ok: true, stopped, status: runner.getStatus() });
  });

  app.use(express.static(publicDir));

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  const server = await new Promise((resolve) => {
    const instance = app.listen(port, host, () => {
      resolve(instance);
    });
  });

  return {
    server,
    host,
    port,
    getStatus() {
      return runner.getStatus();
    },
    stopRunner() {
      return runner.stop();
    }
  };
}
