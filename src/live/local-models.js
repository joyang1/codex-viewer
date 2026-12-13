import fs from 'node:fs/promises';

const validWindow = value => Number.isSafeInteger(value) && value > 0;

export function normalizeLocalModels(cache, defaults = {}) {
  const seen = new Set();
  return (Array.isArray(cache?.models) ? cache.models : [])
    .filter((model) => model && typeof model.slug === 'string' && model.slug.trim() && model.visibility === 'list')
    .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))
    .flatMap((model) => {
      const value = model.slug.trim();
      if (seen.has(value)) return [];
      seen.add(value);
      const entry = { value, label: String(model.display_name || value) };
      // Codex applies the configured size before reserving model-specific headroom.
      const maximum = validWindow(model.max_context_window) ? model.max_context_window : null;
      const nominal = validWindow(model.context_window) ? model.context_window : maximum;
      const configured = defaults.model_context_window;
      const size = validWindow(configured) ? Math.min(configured, maximum ?? configured) : nominal;
      if (size) {
        entry.context_window = size;
        const percent = model.effective_context_window_percent;
        if (Number.isInteger(percent) && percent > 0 && percent <= 100) {
          entry.effective_context_window_percent = percent;
        }
      }
      return [entry];
    });
}

export async function readLocalModels(cachePath, defaults) {
  try {
    const cache = JSON.parse(await fs.readFile(cachePath, 'utf8'));
    return { models: normalizeLocalModels(cache, defaults), source: cachePath, fetched_at: cache.fetched_at || null, available: true };
  } catch {
    return { models: [], source: cachePath, fetched_at: null, available: false };
  }
}
