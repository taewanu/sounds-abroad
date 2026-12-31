import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, sep } from 'node:path';

export function persistentTools(name: 'pnpm' | 'codex') {
  const { stdout } = spawnSync('/usr/bin/which', ['-a', name], { encoding: 'utf8' });
  const temporary = realpathSync(tmpdir()) + sep;
  const paths = new Set(stdout?.split('\n'));
  return [...paths].filter((path) => {
    if (!isAbsolute(path) || path.split(sep).includes('tmp') || path.includes(':')) return false;
    try {
      const resolved = realpathSync(path);
      return !resolved.startsWith(temporary) && !resolved.split(sep).includes('tmp');
    } catch {
      return false;
    }
  });
}

export function selectScheduleTools(
  managers: string[],
  clients: string[],
  runs: (command: string, path: string) => boolean,
  resolveClient: (path: string) => string | undefined,
) {
  let foundManager = false;
  if (!clients.length) throw new Error('No persistent codex executable found on PATH.');
  for (const pnpm of managers) {
    for (const codex of clients) {
      // launchd starts pnpm by absolute path, but the publisher looks up codex by name.
      const path = [
        dirname(process.execPath),
        dirname(codex),
        dirname(pnpm),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/usr/bin',
        '/bin',
        '/usr/sbin',
        '/sbin',
      ].join(':');
      if (!runs(pnpm, path)) continue;
      foundManager = true;
      if (resolveClient(path) === codex && runs('codex', path)) return { pnpm, path };
    }
  }
  const tool = foundManager ? 'codex' : 'pnpm';
  throw new Error(
    `No working ${tool} on the scheduled PATH. Check ${tool} --version outside your shell.`,
  );
}
