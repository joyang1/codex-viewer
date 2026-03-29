const els = {
  summary: document.querySelector('#summary'),
  categoryChart: document.querySelector('#category-chart'),
  tokenChart: document.querySelector('#token-chart'),
  events: document.querySelector('#events'),
  detail: document.querySelector('#event-detail'),
  category: document.querySelector('#category'),
  query: document.querySelector('#query'),
  limit: document.querySelector('#limit'),
  reload: document.querySelector('#reload'),
  projectRoots: document.querySelector('#project-roots'),
  projectList: document.querySelector('#project-list'),
  projectEmpty: document.querySelector('#project-empty'),
  selectedProject: document.querySelector('#live-selected-project'),
  livePrompt: document.querySelector('#live-prompt'),
  liveModel: document.querySelector('#live-model'),
  liveSandbox: document.querySelector('#live-sandbox'),
  liveProfile: document.querySelector('#live-profile'),
  liveRawArgs: document.querySelector('#live-rawargs'),
  liveStart: document.querySelector('#live-start'),
  liveStop: document.querySelector('#live-stop'),
  liveNote: document.querySelector('#live-note')
};

const state = {
  mode: 'live',
  summary: null,
  loadedAt: null,
  inputPath: null,
  files: [],
  events: [],
  live: null,
  selectedEventId: null,
  projects: {
    roots: [],
    items: [],
    selected: null
  },
  selectedProject: null
};

function formatInt(value) {
  return new Intl.NumberFormat().format(value || 0);
}

function formatTime(value) {
  if (!value) {
    return '-';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

function formatDuration(ms) {
  if (ms == null) return 'n/a';
  if (ms < 1000) return `${ms}ms`;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}m ${sec}s`;
}

function debounce(fn, wait = 200) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

function parseRawArgs(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) {
    return [];
  }
  return trimmed.split(/\s+/);
}

function setLiveNote(text, isError = false) {
  els.liveNote.textContent = text;
  els.liveNote.style.color = isError ? '#b45309' : '';
}

function resolveStatus() {
  return state.live?.status || { state: 'idle', eventCount: 0 };
}

function renderSummary() {
  const summary = state.summary;
  if (!summary) {
    els.summary.innerHTML = '<p>Loading...</p>';
    return;
  }

  const status = resolveStatus();
  const liveCommand = state.live?.command
    ? `${state.live.command.bin} ${state.live.command.args.join(' ')}`
    : 'n/a';

  els.summary.innerHTML = `
    <div class="summary-grid">
      <div class="card">
        <div class="label">Events</div>
        <div class="value">${formatInt(summary.totalEvents)}</div>
      </div>
      <div class="card">
        <div class="label">Total Tokens</div>
        <div class="value">${formatInt(summary.tokens.total)}</div>
      </div>
      <div class="card">
        <div class="label">Duration</div>
        <div class="value">${formatDuration(summary.range.durationMs)}</div>
      </div>
      <div class="card">
        <div class="label">Trace Files</div>
        <div class="value">${formatInt(state.files.length)}</div>
      </div>
    </div>
    <p>
      <strong>Mode:</strong> ${state.mode}<br />
      <strong>Input:</strong> ${state.inputPath}<br />
      <strong>Loaded:</strong> ${formatTime(state.loadedAt)}<br />
      <strong>Status:</strong> ${status.state || 'n/a'} (events: ${formatInt(status.eventCount || 0)})<br />
      <strong>Project:</strong> ${state.live?.projectPath || state.selectedProject || '-'}<br />
      <strong>Command:</strong> ${liveCommand}
    </p>
  `;
}

function renderBars(container, rows) {
  container.innerHTML = '';
  if (!rows.length) {
    container.innerHTML = '<p>No data</p>';
    return;
  }

  const max = Math.max(...rows.map((row) => row.value), 1);

  rows.forEach((row) => {
    const ratio = Math.max(row.value / max, 0.01) * 100;
    const item = document.createElement('div');
    item.className = 'bar-row';
    item.innerHTML = `
      <span>${row.label}</span>
      <div class="bar"><span style="width:${ratio}%"></span></div>
      <strong>${formatInt(row.value)}</strong>
    `;
    container.appendChild(item);
  });
}

function renderCategoryChart() {
  const counts = state.summary?.categoryCounts || {};
  const rows = Object.entries(counts)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
  renderBars(els.categoryChart, rows);
}

function renderTokenChart() {
  const tokens = state.summary?.tokens || { input: 0, output: 0, total: 0, context: 0 };
  const rows = [
    { label: 'input', value: tokens.input },
    { label: 'output', value: tokens.output },
    { label: 'total', value: tokens.total },
    { label: 'context', value: tokens.context }
  ];
  renderBars(els.tokenChart, rows);
}

function renderEvents() {
  els.events.innerHTML = '';
  let selected = null;

  state.events.forEach((event) => {
    const tr = document.createElement('tr');
    tr.setAttribute('data-clickable', 'true');

    if (event.id === state.selectedEventId) {
      selected = event;
      tr.style.background = '#f0f9f6';
    }

    const callName = event.toolName || event.skillName || event.agentMdRef || '-';
    const tokenTotal = event.tokens?.total || 0;

    tr.innerHTML = `
      <td>${event.id}</td>
      <td>${formatTime(event.timestamp)}</td>
      <td>
        <span class="badge ${event.category === 'parse_error' ? 'warn' : ''}">${event.category}</span>
      </td>
      <td>${event.direction}</td>
      <td>${event.title}</td>
      <td>${event.model || callName}</td>
      <td>${formatInt(tokenTotal)}</td>
    `;

    tr.addEventListener('click', () => {
      state.selectedEventId = event.id;
      els.detail.textContent = JSON.stringify(event, null, 2);
    });

    els.events.appendChild(tr);
  });

  if (!state.events.length) {
    els.events.innerHTML = '<tr><td colspan="7">No events matched your filters.</td></tr>';
    els.detail.textContent = 'No event selected.';
    return;
  }

  if (selected) {
    els.detail.textContent = JSON.stringify(selected, null, 2);
  }
}

function renderProjects() {
  const projects = state.projects.items || [];

  els.projectRoots.textContent = state.projects.roots.length
    ? `Roots: ${state.projects.roots.join(' | ')}`
    : 'Roots: n/a';

  els.projectList.innerHTML = '';

  if (!projects.length) {
    els.projectEmpty.style.display = 'block';
    els.selectedProject.textContent = 'Selected: -';
    return;
  }

  els.projectEmpty.style.display = 'none';

  projects.forEach((project) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `project-item ${state.selectedProject === project.path ? 'selected' : ''}`;
    button.innerHTML = `
      <span class="project-name">${project.name}</span>
      <span class="project-path">${project.path}</span>
      <span class="project-markers">${project.markers?.join(', ') || 'workspace'}</span>
    `;

    button.addEventListener('click', () => {
      selectProject(project.path);
    });

    li.appendChild(button);
    els.projectList.appendChild(li);
  });

  els.selectedProject.textContent = `Selected: ${state.selectedProject || '-'}`;
}

async function syncSelectedProject(projectPath) {
  const res = await fetch('/api/projects/select', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectPath })
  });

  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(payload.error || 'Failed to select project');
  }
}

async function selectProject(projectPath) {
  state.selectedProject = projectPath;
  renderProjects();

  try {
    await syncSelectedProject(projectPath);
    setLiveNote(`Project selected: ${projectPath}`);
  } catch (error) {
    setLiveNote(error.message, true);
  }
}

function syncInputDefaultsFromStatus() {
  const args = state.live?.command?.args || [];

  if (!els.liveModel.value) {
    const modelIndex = args.indexOf('-m');
    if (modelIndex >= 0 && args[modelIndex + 1]) {
      els.liveModel.value = args[modelIndex + 1];
    }
  }

  if (!els.liveSandbox.value) {
    const sandboxIndex = args.indexOf('-s');
    if (sandboxIndex >= 0 && args[sandboxIndex + 1]) {
      els.liveSandbox.value = args[sandboxIndex + 1];
    }
  }

  if (!els.liveProfile.value) {
    const profileIndex = args.indexOf('-p');
    if (profileIndex >= 0 && args[profileIndex + 1]) {
      els.liveProfile.value = args[profileIndex + 1];
    }
  }
}

async function loadSummary() {
  const res = await fetch('/api/summary');
  if (!res.ok) {
    throw new Error(`Failed to load summary: ${res.status}`);
  }

  const payload = await res.json();
  state.summary = payload.summary;
  state.mode = payload.mode || state.mode;
  state.loadedAt = payload.loadedAt;
  state.inputPath = payload.inputPath;
  state.files = payload.files || [];
  state.live = payload.live || state.live;

  if (payload.projects) {
    state.projects = payload.projects;
  }

  if (!state.selectedProject) {
    state.selectedProject = payload.projects?.selected || payload.live?.projectPath || payload.projects?.items?.[0]?.path || null;
  }

  if (payload.live?.projectPath) {
    state.selectedProject = payload.live.projectPath;
  }
}

async function loadProjects() {
  const res = await fetch('/api/projects');
  if (!res.ok) {
    return;
  }

  const payload = await res.json();
  state.projects = payload;

  if (!state.selectedProject) {
    state.selectedProject = payload.selected || payload.items?.[0]?.path || null;
  }
}

async function loadLiveStatus() {
  const res = await fetch('/api/live/status');
  if (!res.ok) {
    return;
  }

  const payload = await res.json();
  state.live = payload;

  if (payload.projectPath) {
    state.selectedProject = payload.projectPath;
  }
}

async function loadEvents() {
  const params = new URLSearchParams({
    category: els.category.value || 'all',
    q: els.query.value || '',
    limit: String(els.limit.value || 200)
  });

  const res = await fetch(`/api/events?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Failed to load events: ${res.status}`);
  }

  const payload = await res.json();
  state.events = payload.items || [];
}

async function refreshAll() {
  try {
    await Promise.all([loadSummary(), loadProjects(), loadLiveStatus(), loadEvents()]);
    renderSummary();
    renderProjects();
    syncInputDefaultsFromStatus();
    renderCategoryChart();
    renderTokenChart();
    renderEvents();
  } catch (error) {
    els.summary.innerHTML = `<p>Load failed: ${error.message}</p>`;
    setLiveNote(error.message, true);
  }
}

async function refreshButtonAction() {
  if (state.mode === 'file') {
    const res = await fetch('/api/reload', { method: 'POST' });
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload.error || `Reload failed (${res.status})`);
    }
  }

  await refreshAll();
}

async function startLiveTask() {
  const prompt = String(els.livePrompt.value || '').trim();
  if (!prompt) {
    setLiveNote('Please provide a prompt before starting.', true);
    return;
  }

  const projectPath = state.selectedProject;
  if (!projectPath) {
    setLiveNote('Please select a project on the left.', true);
    return;
  }

  els.liveStart.disabled = true;
  setLiveNote('Starting live Codex task...');

  try {
    const body = {
      projectPath,
      prompt,
      model: String(els.liveModel.value || '').trim() || undefined,
      sandbox: String(els.liveSandbox.value || '').trim() || undefined,
      profile: String(els.liveProfile.value || '').trim() || undefined,
      rawArgs: parseRawArgs(els.liveRawArgs.value)
    };

    const res = await fetch('/api/live/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || `Start failed (${res.status})`);
    }

    state.selectedEventId = null;
    setLiveNote(`Started run #${payload.live?.runId || '-'}`);
    await refreshAll();
  } catch (error) {
    setLiveNote(error.message, true);
  } finally {
    els.liveStart.disabled = false;
  }
}

async function stopLiveTask() {
  els.liveStop.disabled = true;
  setLiveNote('Stopping live task...');

  try {
    const res = await fetch('/api/live/stop', { method: 'POST' });
    const payload = await res.json().catch(() => ({}));

    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || `Stop failed (${res.status})`);
    }

    setLiveNote('Live task stop requested.');
    await refreshAll();
  } catch (error) {
    setLiveNote(error.message, true);
  } finally {
    els.liveStop.disabled = false;
  }
}

const onFilterChange = debounce(() => {
  loadEvents()
    .then(renderEvents)
    .catch((error) => {
      els.events.innerHTML = `<tr><td colspan="7">${error.message}</td></tr>`;
    });
}, 250);

els.category.addEventListener('change', onFilterChange);
els.query.addEventListener('input', onFilterChange);
els.limit.addEventListener('change', onFilterChange);
els.reload.addEventListener('click', () => {
  refreshButtonAction().catch((error) => {
    setLiveNote(error.message, true);
  });
});
els.liveStart.addEventListener('click', () => {
  startLiveTask();
});
els.liveStop.addEventListener('click', () => {
  stopLiveTask();
});

refreshAll();

setInterval(() => {
  if (state.mode === 'live') {
    refreshAll();
  }
}, 1300);
