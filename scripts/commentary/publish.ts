import { readFile } from 'node:fs/promises';

import { CommentarySchema, type Commentary } from '../../src/lib/chart-schema';
import { DEFAULT_LANG, type CommentaryStore } from '../../src/lib/commentary-store';
import { assertObjectStoreEnv } from '../lib/object-store';
import { isActiveCard } from './active-card';
import { judgeWithCodex, fetchSourceText, groundEntry } from './ground';
import { parseCandidateStore } from './parse-store';
import { publishStore } from './publish-store';
import { lockPublisher } from './publisher-lock';
import { preparePublication, readPublishes, uploadPublishes } from './publishes';
import { readForUpdate } from './read-for-update';
import { repairWithCodex } from './repair';
import { routeStore } from './route';
import { backupCommentary, readLiveCommentary, uploadCommentary } from './upload-commentary';

assertObjectStoreEnv('Configure the manual commentary publisher.');

const args = process.argv.slice(2);
const replace = args.includes('--replace');
const fill = args.includes('--fill');
const files = args.filter((arg) => !arg.startsWith('--'));
if (files.length !== 1 || args.length !== (fill || replace ? 2 : 1)) {
  throw new Error(
    'Usage: pnpm commentary:fill <file> or pnpm commentary:publish <file> [--replace]',
  );
}

const raw: unknown = JSON.parse(await readFile(files[0], 'utf8'));
const parsed = parseCandidateStore(raw);
if (!parsed.ok) {
  console.error(`Publish blocked (${parsed.errors.length} schema issue(s)):`);
  for (const error of parsed.errors) console.error(`  - ${error}`);
  process.exit(1);
}

function missingCards(store: CommentaryStore, live: CommentaryStore, now: Date) {
  return Object.fromEntries(
    Object.entries(store).filter(([key, card]) => {
      if (!key.startsWith(DEFAULT_LANG + ':') || !key.includes('|')) return false;
      if (Date.parse(card.generatedAt) > now.getTime() || !isActiveCard(key, card, now))
        return false;
      if (!Object.hasOwn(live, key)) return true;
      const current = CommentarySchema.safeParse(live[key]);
      return current.success && !isActiveCard(key, current.data, now);
    }),
  );
}

async function publish(store: CommentaryStore) {
  using _lock = lockPublisher();
  const live = await readForUpdate(readLiveCommentary);
  const candidates = fill ? missingCards(store, live.value, new Date()) : store;
  if (fill && !Object.keys(candidates).length) {
    console.log('No gaps to fill. The live store is unchanged.');
    return;
  }

  const priorPublishes = await readForUpdate(readPublishes);

  let judgeCalls = 0;
  const ground = (entry: Commentary, trackKey: string) =>
    groundEntry(
      entry,
      {
        fetchSourceText,
        judge(prompt) {
          judgeCalls++;
          return judgeWithCodex(prompt);
        },
      },
      trackKey,
    );

  const {
    published: accepted,
    dropped,
    judgedBy,
    repairCalls,
    repairFailures,
  } = await routeStore(candidates, { ground, repair: fill ? repairWithCodex : undefined });
  const judgeFailures = dropped.filter((drop) => drop.judgeFailed).length;
  if (fill)
    console.log(
      `Judge calls: ${judgeCalls}. Judge failures: ${judgeFailures}. Repair calls: ${repairCalls}. Repair failures: ${repairFailures}.`,
    );
  for (const { key, reasons } of dropped) {
    console.warn(`Dropped "${key}": ${reasons.join('; ')}`);
  }

  // An outage during judging must never turn a replacement into an empty store.
  if (!Object.keys(accepted).length) {
    throw new Error(
      `No entries cleared the gate (${dropped.length} dropped). Not publishing an empty store.`,
    );
  }

  const now = new Date();
  const published = fill ? missingCards(accepted, live.value, now) : accepted;
  const publishedCount = Object.keys(published).length;
  if (!publishedCount) {
    console.log('All accepted cards expired during verification. The live store is unchanged.');
    return;
  }
  const publishedAt = now.toISOString();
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
}

await publish(parsed.store);
