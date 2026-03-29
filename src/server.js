import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeRecords, filterEvents } from './core/analyze.js';
import { loadRawEvents } from './core/load-events.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '..', 'public');

async function buildState(inputPath) {
  const loaded = await loadRawEvents(inputPath);
  const analyzed = analyzeRecords(loaded.records);

  return {
    inputPath: path.resolve(inputPath),
    files: loaded.files,
    loadedAt: new Date().toISOString(),
    summary: analyzed.summary,
    events: analyzed.events
  };
}

export async function startServer({ inputPath, host = '127.0.0.1', port = 3789 }) {
  const app = express();

  let state = await buildState(inputPath);

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, loadedAt: state.loadedAt });
  });

  app.get('/api/summary', (_req, res) => {
    res.json({
      mode: 'file',
      inputPath: state.inputPath,
      files: state.files,
      loadedAt: state.loadedAt,
      summary: state.summary,
      live: null
    });
  });

  app.get('/api/events', (req, res) => {
    res.json(filterEvents(state.events, req.query));
  });

  app.get('/api/events/:id', (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    const event = state.events.find((item) => item.id === id);

    if (!event) {
      res.status(404).json({ error: `Event ${req.params.id} not found` });
      return;
    }

    res.json(event);
  });

  app.post('/api/reload', async (_req, res) => {
    try {
      state = await buildState(inputPath);
      res.json({ ok: true, loadedAt: state.loadedAt, eventCount: state.events.length });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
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
    state
  };
}
