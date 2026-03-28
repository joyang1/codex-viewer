export function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function walkObject(root, visitor) {
  const seen = new WeakSet();

  function walk(value, path) {
    visitor(value, path);

    if (!isObject(value) && !Array.isArray(value)) {
      return;
    }

    if (isObject(value) || Array.isArray(value)) {
      if (seen.has(value)) {
        return;
      }
      seen.add(value);
    }

    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, [...path, index]));
      return;
    }

    Object.entries(value).forEach(([key, child]) => {
      walk(child, [...path, key]);
    });
  }

  walk(root, []);
}

export function normalizeKey(key) {
  return String(key).trim().toLowerCase();
}

export function toArray(value) {
  if (value == null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

export function safeJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

export function safeStringify(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return '[unserializable]';
  }
}

export function uniq(values) {
  return [...new Set(values.filter(Boolean))];
}

export function toIsoMaybe(value) {
  if (value == null) {
    return null;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  return null;
}

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}
