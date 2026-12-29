import { readFile } from 'node:fs/promises';

import type { Commentary } from '../../src/lib/chart-schema';
import { assertObjectStoreEnv } from '../lib/object-store';
import { judgeWithCodex, fetchSourceText, groundEntry } from './ground';
import { parseCandidateStore } from './parse-store';
import { publishStore } from './publish-store';
import { lockPublisher } from './publisher-lock';
import { preparePublication, readPublishes, uploadPublishes } from './publishes';
import { readForUpdate } from './read-for-update';
import { routeStore } from './route';
import { backupCommentary, readLiveCommentary, uploadCommentary } from './upload-commentary';

assertObjectStoreEnv('Run via: pnpm commentary:publish <file>.');

const args = process.argv.slice(2);
const replace = args.includes('--replace');
const file = args.find((arg) => !arg.startsWith('--'));
if (!file) {
  throw new Error('Usage: pnpm commentary:publish <candidate.json> [--replace]');
}

const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
const parsed = parseCandidateStore(raw);
if (!parsed.ok) {
  console.error(`Publish blocked (${parsed.errors.length} schema issue(s)):`);
  for (const error of parsed.errors) console.error(`  - ${error}`);
  process.exit(1);
}

using _lock = lockPublisher();
const live = await readForUpdate(readLiveCommentary);
const priorPublishes = await readForUpdate(readPublishes);

const ground = (entry: Commentary, trackKey: string) =>
  groundEntry(entry, { fetchSourceText, judge: judgeWithCodex }, trackKey);

const { published, dropped, judgedBy } = await routeStore(parsed.store, { ground });
for (const { key, reasons } of dropped) {
  console.warn(`Dropped "${key}": ${reasons.join('; ')}`);
}

// An outage during judging must never turn a replacement into an empty store.
const publishedCount = Object.keys(published).length;
if (publishedCount === 0) {
  throw new Error(
    `No entries cleared the gate (${dropped.length} dropped). Not publishing an empty store.`,
  );
}

const publishedAt = new Date().toISOString();
const { cards, ledger } = preparePublication(
  priorPublishes.value,
  published,
  Object.fromEntries(Object.entries(judgedBy).map(([key, judge]) => [key, { judge }])),
  publishedAt,
);
const { url, backupUrl, publishesUrl, total } = await publishStore(
  cards,
  live.value,
  { replace },
  {
    backupLiveStore: () => backupCommentary(publishedAt),
    uploadPublishLedger: () => uploadPublishes(ledger, priorPublishes.etag),
    uploadStore: (store) => uploadCommentary(store, live.etag),
  },
);
if (backupUrl) console.log(`Backed up current store -> ${backupUrl}`);
console.log(`Publish ledger updated -> ${publishesUrl}`);
console.log(
  `Published ${publishedCount} entr(ies), dropped ${dropped.length}; store now ${total} -> ${url}`,
);
