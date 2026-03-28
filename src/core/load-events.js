import fs from 'node:fs/promises';
import path from 'node:path';
import { safeJsonParse, toArray } from './utils.js';

const TRACE_EXTENSIONS = new Set(['.json', '.jsonl', '.ndjson']);

async function statSafe(targetPath) {
  try {
    return await fs.stat(targetPath);
  } catch {
    return null;
  }
}

async function collectTraceFiles(inputPath) {
  const absolutePath = path.resolve(inputPath);
  const stats = await statSafe(absolutePath);

  if (!stats) {
    throw new Error(`Input path does not exist: ${absolutePath}`);
  }

  if (stats.isFile()) {
    return [absolutePath];
  }

  const files = [];

  async function walk(dirPath) {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    await Promise.all(
      entries.map(async (entry) => {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
          return;
        }

        if (!entry.isFile()) {
          return;
        }

        const ext = path.extname(entry.name).toLowerCase();
        if (TRACE_EXTENSIONS.has(ext)) {
          files.push(fullPath);
        }
      })
    );
  }

  await walk(absolutePath);
  files.sort();
  return files;
}

function eventFromLine({ filePath, lineNumber, content }) {
  const parsed = safeJsonParse(content);
  if (!parsed.ok) {
    return {
      __parseError: parsed.error?.message || 'Invalid JSON line',
      __rawLine: content,
      __source: { file: filePath, line: lineNumber }
    };
  }

  return {
    __source: { file: filePath, line: lineNumber },
    payload: parsed.value
  };
}

function unwrapPayload(record) {
  const payload = record.payload;

  if (payload == null) {
    return [];
  }

  if (Array.isArray(payload)) {
    return payload.map((item, index) => ({
      payload: item,
      __source: {
        ...record.__source,
        childIndex: index
      }
    }));
  }

  if (payload.events && Array.isArray(payload.events)) {
    return payload.events.map((item, index) => ({
      payload: item,
      __source: {
        ...record.__source,
        childIndex: index
      }
    }));
  }

  return [record];
}

async function readJsonLinesFile(filePath) {
  const text = await fs.readFile(filePath, 'utf8');
  const lines = text.split(/\r?\n/);
  const records = [];

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    records.push(eventFromLine({ filePath, lineNumber: index + 1, content: trimmed }));
  });

  return records.flatMap((record) => {
    if (record.__parseError) {
      return [record];
    }
    return unwrapPayload(record);
  });
}

async function readJsonFile(filePath) {
  const text = await fs.readFile(filePath, 'utf8');
  const parsed = safeJsonParse(text);

  if (!parsed.ok) {
    return [
      {
        __parseError: parsed.error?.message || 'Invalid JSON file',
        __rawLine: text,
        __source: { file: filePath, line: 1 }
      }
    ];
  }

  const payloads = toArray(parsed.value?.events ?? parsed.value);
  return payloads.map((payload, index) => ({
    payload,
    __source: {
      file: filePath,
      line: 1,
      childIndex: index
    }
  }));
}

async function readSingleFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jsonl' || ext === '.ndjson') {
    return readJsonLinesFile(filePath);
  }
  return readJsonFile(filePath);
}

export async function loadRawEvents(inputPath) {
  const files = await collectTraceFiles(inputPath);

  if (!files.length) {
    throw new Error(`No trace files found under: ${path.resolve(inputPath)}`);
  }

  const records = [];

  for (const filePath of files) {
    const fileRecords = await readSingleFile(filePath);
    records.push(...fileRecords);
  }

  return {
    files,
    records
  };
}
