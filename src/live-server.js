import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeRecords, filterEvents } from './core/analyze.js';
import { collectProjects, isPathInsideRoots } from './live/projects.js';
import { startLiveRunner } from './live/runner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '..', 'public');

function makeIdleStatus() {
  return {
    state: 'idle',
    pid: null,
    startedAt: null,
    exitedAt: null,
    exitCode: null,
    signal: null,
    error: null,
    eventCount: 0
  };
}

function pickNonEmpty(value, fallback) {
  if (value == null) {
    return fallback;
  }

  const text = String(value).trim();
  return text ? text : fallback;
}

export async function startLiveServer({ host = '127.0.0.1', port = 3789, runnerOptions = {} }) {
  const app = express();

  const records = [];
  let analysis = analyzeRecords(records);

  const maxEvents = Number.isFinite(runnerOptions.maxEvents)
    ? Math.max(100, Number(runnerOptions.maxEvents))
    : 5000;

  const projectRoots = Array.isArray(runnerOptions.projectRoots) && runnerOptions.projectRoots.length
    ? [...new Set(runnerOptions.projectRoots.map((item) => path.resolve(String(item))))]
    : [path.resolve(process.cwd())];

  const defaultRunnerConfig = {
    codexBin: pickNonEmpty(runnerOptions.codexBin, 'codex'),
    model: pickNonEmpty(runnerOptions.model, null),
    sandbox: pickNonEmpty(runnerOptions.sandbox, null),
    profile: pickNonEmpty(runnerOptions.profile, null),
    rawArgs: Array.isArray(runnerOptions.rawArgs) ? runnerOptions.rawArgs.map((item) => String(item)) : []
  };

  let runIdCounter = 0;

  const session = {
    runner: null,
    runId: null,
    projectPath: path.resolve(runnerOptions.defaultProjectPath || projectRoots[0]),
    command: null,
    status: makeIdleStatus()
  };

  function recalculate() {
    analysis = analyzeRecords(records);
  }

  function resetRecords() {
    records.length = 0;
    recalculate();
  }

  function getStatus() {
    if (session.runner) {
      return session.runner.getStatus();
    }
    return { ...session.status };
  }

  function getLivePayload() {
    return {
      runId: session.runId,
      projectPath: session.projectPath,
      command: session.command,
      status: getStatus()
    };
  }

  function assertProjectAllowed(projectPath) {
    const resolved = path.resolve(projectPath);

    if (!isPathInsideRoots(resolved, projectRoots)) {
      throw new Error(`Project path is outside allowed roots: ${resolved}`);
    }

    return resolved;
  }

  async function getProjectsPayload() {
    const projects = await collectProjects({ roots: projectRoots });

    let selected = session.projectPath;
    if (!projects.items.some((item) => item.path === selected)) {
      selected = projects.items[0]?.path || projects.roots[0] || session.projectPath;
      session.projectPath = selected;
    }

    return {
      roots: projects.roots,
      items: projects.items,
      selected
    };
  }

  function stopSession() {
    if (!session.runner) {
      return false;
    }

    const stopped = session.runner.stop();
    session.status = session.runner.getStatus();
    return stopped;
  }

  function startSession({ projectPath, prompt, model, sandbox, profile, rawArgs }) {
    if (!prompt || !String(prompt).trim()) {
      throw new Error('Prompt is required to start a live codex session');
    }

    const resolvedProject = assertProjectAllowed(projectPath || session.projectPath || projectRoots[0]);

    if (session.runner) {
      session.runner.stop();
      session.runner = null;
    }

    resetRecords();

    runIdCounter += 1;
    const runId = runIdCounter;
    session.runId = runId;
    session.projectPath = resolvedProject;

    const nextConfig = {
      codexBin: defaultRunnerConfig.codexBin,
      cwd: resolvedProject,
      cd: resolvedProject,
      prompt: String(prompt),
      model: pickNonEmpty(model, defaultRunnerConfig.model),
      sandbox: pickNonEmpty(sandbox, defaultRunnerConfig.sandbox),
      profile: pickNonEmpty(profile, defaultRunnerConfig.profile),
      rawArgs: Array.isArray(rawArgs) && rawArgs.length
        ? rawArgs.map((item) => String(item))
        : defaultRunnerConfig.rawArgs,
      onRecord(record) {
        if (session.runId !== runId) {
          return;
        }

        records.push(record);
        if (records.length > maxEvents) {
          records.splice(0, records.length - maxEvents);
        }

        recalculate();
      },
      onStatus(status) {
        if (session.runId !== runId) {
          return;
        }
        session.status = { ...status };
      }
    };

    const runner = startLiveRunner(nextConfig);

    session.runner = runner;
    session.command = runner.command;
    session.status = runner.getStatus();

    return getLivePayload();
  }

  if (runnerOptions.initialPrompt && String(runnerOptions.initialPrompt).trim()) {
    startSession({
      projectPath: session.projectPath,
      prompt: String(runnerOptions.initialPrompt),
      model: runnerOptions.model,
      sandbox: runnerOptions.sandbox,
      profile: runnerOptions.profile,
      rawArgs: runnerOptions.rawArgs
    });
  }

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'live', status: getStatus() });
  });

  app.get('/api/projects', async (_req, res) => {
    try {
      res.json(await getProjectsPayload());
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post('/api/projects/select', (req, res) => {
    try {
      const selected = assertProjectAllowed(req.body?.projectPath || session.projectPath);
      session.projectPath = selected;
      res.json({ ok: true, selected });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.get('/api/summary', async (_req, res) => {
    let projects = { roots: projectRoots, items: [], selected: session.projectPath };

    try {
      projects = await getProjectsPayload();
    } catch {
      // Fallback to minimal project payload if listing fails.
    }

    res.json({
      mode: 'live',
      inputPath: 'live:codex-exec-json-stream',
      files: ['live:stdout', 'live:stderr'],
      loadedAt: new Date().toISOString(),
      summary: analysis.summary,
      live: getLivePayload(),
      projects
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
      ...getLivePayload(),
      bufferSize: records.length,
      maxEvents
    });
  });

  app.post('/api/live/start', (req, res) => {
    try {
      const payload = startSession({
        projectPath: req.body?.projectPath,
        prompt: req.body?.prompt,
        model: req.body?.model,
        sandbox: req.body?.sandbox,
        profile: req.body?.profile,
        rawArgs: req.body?.rawArgs
      });

      res.json({ ok: true, live: payload });
    } catch (error) {
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.post('/api/live/stop', (_req, res) => {
    const stopped = stopSession();
    res.json({ ok: true, stopped, live: getLivePayload() });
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
    getStatus,
    stopRunner: stopSession
  };
}
