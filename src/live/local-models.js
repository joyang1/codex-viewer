import fs from 'node:fs/promises';

export function normalizeLocalModels(cache) {
  const seen = new Set();
  return (Array.isArray(cache?.models) ? cache.models : [])
    .filter((model) => model && typeof model.slug === 'string' && model.slug.trim() && model.visibility === 'list')
    .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))
    .flatMap((model) => {
      const value = model.slug.trim();
      if (seen.has(value)) return [];
      seen.add(value);
      return [{ value, label: String(model.display_name || value), ...(Number.isFinite(model.context_window) && model.context_window > 0 ? { context_window: model.context_window } : {}) }];
    });
}

export async function readLocalModels(cachePath) {
  try {
    const cache = JSON.parse(await fs.readFile(cachePath, 'utf8'));
    return { models: normalizeLocalModels(cache), source: cachePath, fetched_at: cache.fetched_at || null, available: true };
  } catch {
    return { models: [], source: cachePath, fetched_at: null, available: false };
  }
}
