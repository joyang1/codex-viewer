const els = {
  summary: document.querySelector('#summary'),
  categoryChart: document.querySelector('#category-chart'),
  tokenChart: document.querySelector('#token-chart'),
  events: document.querySelector('#events'),
  detail: document.querySelector('#event-detail'),
  category: document.querySelector('#category'),
  query: document.querySelector('#query'),
  limit: document.querySelector('#limit'),
  reload: document.querySelector('#reload')
};

const state = {
  mode: 'file',
  summary: null,
  loadedAt: null,
  inputPath: null,
  files: [],
  events: [],
  live: null,
  selectedEventId: null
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

function renderSummary() {
  const summary = state.summary;
  if (!summary) {
    els.summary.innerHTML = '<p>Loading...</p>';
    return;
  }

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
      <strong>Status:</strong> ${state.live?.status?.state || 'n/a'} ${state.live?.status?.eventCount != null ? `(events: ${formatInt(state.live.status.eventCount)})` : ''}<br />
      <strong>Command:</strong> ${liveCommand}
    </p>
  `;

  if (state.mode === 'live') {
    els.reload.textContent = 'Stop Live';
  } else {
    els.reload.textContent = 'Reload Trace';
  }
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

async function loadSummary() {
  const res = await fetch('/api/summary');
  if (!res.ok) {
    throw new Error(`Failed to load summary: ${res.status}`);
  }
  const payload = await res.json();
  state.summary = payload.summary;
  state.mode = payload.mode || 'file';
  state.loadedAt = payload.loadedAt;
  state.inputPath = payload.inputPath;
  state.files = payload.files || [];
  state.live = payload.live || null;
}

async function loadLiveStatus() {
  const res = await fetch('/api/live/status');
  if (!res.ok) {
    return;
  }
  const payload = await res.json();
  state.live = payload;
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
    await Promise.all([loadSummary(), loadEvents(), loadLiveStatus()]);
    renderSummary();
    renderCategoryChart();
    renderTokenChart();
    renderEvents();
  } catch (error) {
    els.summary.innerHTML = `<p>Load failed: ${error.message}</p>`;
  }
}

async function reloadTrace() {
  els.reload.disabled = true;
  els.reload.textContent = state.mode === 'live' ? 'Stopping...' : 'Reloading...';
  try {
    const endpoint = state.mode === 'live' ? '/api/live/stop' : '/api/reload';
    const res = await fetch(endpoint, { method: 'POST' });
    if (!res.ok) {
      const payload = await res.json();
      throw new Error(payload.error || `Reload failed (${res.status})`);
    }
    await refreshAll();
  } catch (error) {
    alert(error.message);
  } finally {
    els.reload.disabled = false;
    els.reload.textContent = state.mode === 'live' ? 'Stop Live' : 'Reload Trace';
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
els.reload.addEventListener('click', reloadTrace);

refreshAll();

setInterval(() => {
  if (state.mode === 'live') {
    refreshAll();
  }
}, 1200);
