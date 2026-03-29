import path from 'node:path';

export function buildCodexExecArgs(options = {}) {
  const args = ['exec', '--json'];

  if (options.model) {
    args.push('-m', String(options.model));
  }

  if (options.sandbox) {
    args.push('-s', String(options.sandbox));
  }

  if (options.profile) {
    args.push('-p', String(options.profile));
  }

  if (options.cd) {
    args.push('-C', path.resolve(String(options.cd)));
  }

  const raw = Array.isArray(options.rawArgs) ? options.rawArgs : [];
  args.push(...raw.map((item) => String(item)));

  if (options.prompt) {
    args.push(String(options.prompt));
  }

  return args;
}
