import { createHash } from 'node:crypto';
import { statSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

type SettingsStamp = Pick<Stats, 'dev' | 'ino' | 'size' | 'mtimeMs'>;

export function readinessMarker(checkout: string, path: string, settings: SettingsStamp) {
  const { dev, ino, size, mtimeMs } = settings;
  return createHash('sha256')
    .update(JSON.stringify({ checkout, path, dev, ino, size, mtimeMs }))
    .digest('hex');
}

export function publisherReadiness(checkout: string, path: string) {
  const settings = statSync(join(checkout, '.env.local'), { throwIfNoEntry: false });
  if (!settings?.isFile())
    throw new Error('Provide existing local publisher settings in this checkout.');
  return readinessMarker(checkout, path, settings);
}

export function isScheduledPreflight(
  path: string,
  environment: Readonly<Record<string, string | undefined>>,
) {
  return (
    environment.COMMENTARY_SCHEDULE_PREFLIGHT === '1' &&
    environment.npm_lifecycle_event === 'commentary:run:local' &&
    !!path &&
    (environment.PATH === path || !!environment.PATH?.endsWith(`:${path}`))
  );
}

export function shellCommand(args: string[]) {
  return args.map((arg) => "'" + arg.replaceAll("'", "'\"'\"'") + "'").join(' ');
}

export async function readReadinessMarker(input: Readable & { isTTY?: boolean }) {
  if (input.isTTY) return null;
  let marker = '';
  input.setEncoding('utf8');
  for await (const chunk of input) {
    if (typeof chunk !== 'string' || Buffer.byteLength(marker) + Buffer.byteLength(chunk) > 65) {
      return null;
    }
    marker += chunk;
  }
  return /^[a-f0-9]{64}\n?$/.test(marker) ? marker.trimEnd() : null;
}
