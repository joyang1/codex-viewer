import fs from 'node:fs/promises';
import path from 'node:path';

const PROJECT_MARKERS = ['.git', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod'];

async function statSafe(targetPath) {
  try {
    return await fs.stat(targetPath);
  } catch {
    return null;
  }
}

async function isDirectory(targetPath) {
  const stats = await statSafe(targetPath);
  return Boolean(stats?.isDirectory());
}

async function detectMarkers(dirPath) {
  const markers = [];

  await Promise.all(
    PROJECT_MARKERS.map(async (marker) => {
      const fullPath = path.join(dirPath, marker);
      const stats = await statSafe(fullPath);
      if (!stats) {
        return;
      }

      if (marker === '.git' && !stats.isDirectory()) {
        return;
      }

      markers.push(marker);
    })
  );

  return markers;
}

async function listImmediateDirectories(rootPath) {
  const entries = await fs.readdir(rootPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => path.join(rootPath, entry.name))
    .sort();
}

function toProjectItem({ projectPath, rootPath, markers }) {
  return {
    id: projectPath,
    name: path.basename(projectPath),
    path: projectPath,
    root: rootPath,
    isRoot: projectPath === rootPath,
    markers: markers.sort()
  };
}

export async function collectProjects({ roots = [] } = {}) {
  const normalizedRoots = [...new Set(roots.map((item) => path.resolve(item)))];

  const validRoots = [];
  for (const rootPath of normalizedRoots) {
    if (await isDirectory(rootPath)) {
      validRoots.push(rootPath);
    }
  }

  const projects = [];
  const seen = new Set();

  for (const rootPath of validRoots) {
    const candidates = [rootPath];

    try {
      const children = await listImmediateDirectories(rootPath);
      candidates.push(...children);
    } catch {
      // Ignore unreadable roots.
    }

    for (const candidate of candidates) {
      const resolved = path.resolve(candidate);
      if (seen.has(resolved)) {
        continue;
      }

      const markers = await detectMarkers(resolved);
      if (!markers.length && resolved !== rootPath) {
        continue;
      }

      seen.add(resolved);
      projects.push(toProjectItem({ projectPath: resolved, rootPath, markers }));
    }
  }

  projects.sort((a, b) => {
    if (a.root !== b.root) {
      return a.root.localeCompare(b.root);
    }

    if (a.isRoot !== b.isRoot) {
      return a.isRoot ? -1 : 1;
    }

    return a.name.localeCompare(b.name);
  });

  return {
    roots: validRoots,
    items: projects
  };
}

export function isPathInsideRoots(targetPath, roots = []) {
  const resolvedTarget = path.resolve(targetPath);

  return roots.some((rootPath) => {
    const resolvedRoot = path.resolve(rootPath);
    return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`);
  });
}
