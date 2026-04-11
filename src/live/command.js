import path from 'node:path';

const KNOWN_COMMANDS = new Set([
  'bash',
  'bun',
  'cargo',
  'cat',
  'codex',
  'curl',
  'deno',
  'docker',
  'echo',
  'find',
  'git',
  'go',
  'gradle',
  'java',
  'javac',
  'ls',
  'make',
  'mvn',
  'node',
  'npm',
  'npx',
  'open',
  'pnpm',
  'python',
  'python3',
  'rg',
  'sed',
  'sh',
  'uv',
  'yarn',
  'zsh'
]);

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const SHELL_META_RE = /[|&;<>()$`]/;
const ENGLISH_TASK_RE =
  /^(please\s+)?(write|create|implement|build|generate|explain|fix|refactor|optimize|design)\b/i;

function pushIfPresent(args, flag, value) {
  if (value == null) {
    return;
  }

  const text = String(value).trim();
  if (!text) {
    return;
  }

  args.push(flag, text);
}

export function buildCodexExecArgs(options = {}) {
  const args = ['exec', '--json'];

  pushIfPresent(args, '-m', options.model);
  pushIfPresent(args, '-s', options.sandbox);
  pushIfPresent(args, '-p', options.profile);

  if (options.cd) {
    pushIfPresent(args, '-C', path.resolve(String(options.cd)));
  }

  if (options.skipGitRepoCheck) {
    args.push('--skip-git-repo-check');
  }

  if (Array.isArray(options.rawArgs)) {
    for (const item of options.rawArgs) {
      const text = String(item || '').trim();
      if (text) {
        args.push(text);
      }
    }
  }

  const prompt = String(options.prompt || '').trim();
  if (prompt) {
    args.push(prompt);
  }

  return args;
}

function stripOuterQuotes(text) {
  const value = String(text || '').trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
}

function firstToken(text) {
  const value = String(text || '').trim();
  if (!value) {
    return '';
  }

  const [token = ''] = value.split(/\s+/, 1);
  return stripOuterQuotes(token);
}

function looksLikeShellCommand(text) {
  const value = String(text || '').trim();
  if (!value) {
    return false;
  }

  if (SHELL_META_RE.test(value)) {
    return true;
  }

  const token = firstToken(value);
  if (!token) {
    return false;
  }

  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
    return true;
  }

  if (token.startsWith('/') || token.startsWith('./') || token.startsWith('../') || token.startsWith('~/')) {
    return true;
  }

  if (token.includes('/')) {
    return true;
  }

  return KNOWN_COMMANDS.has(token);
}

export function isLikelyTaskText(text) {
  const value = String(text || '').trim();
  if (!value) {
    return false;
  }

  if (looksLikeShellCommand(value)) {
    return false;
  }

  if (CJK_RE.test(value)) {
    return true;
  }

  return ENGLISH_TASK_RE.test(value);
}
