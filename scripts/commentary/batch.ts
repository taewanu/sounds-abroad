import { z } from 'zod';

import type { Commentary } from '../../src/lib/chart-schema';
import { CommentaryStoreSchema, type CommentaryStore } from '../../src/lib/commentary-store';
import type { DraftClient } from '../../src/lib/drafting';
import type { GroundingClient } from '../../src/lib/grounding';
import { fetchPublishedCharts } from '../crawl/published-charts';
import { draftEntry } from './draft';
import { AnsweredBySchema, recordOutcomes, type AnsweredBy } from './drops';
import { salvageCommentaryStore } from './fetch-commentary';
import { readDrops } from './fetch-drops';
import { fetchSourceText, groundEntry } from './ground';
import { loadPreviousCharts } from './previous-charts';
import { publishStore } from './publish-store';
import { readPublishes, recordPublishes, uploadPublishes } from './publishes';
import { readForUpdate } from './read-for-update';
import { routeStore } from './route';
import { backupCommentary, readLiveCommentary, uploadCommentary } from './upload-commentary';
import { uploadDrops } from './upload-drops';
import { computeWorklist, type WorklistItem } from './worklist';

export async function selectBatch(
  filter: { limit: number; grep?: string } | { keys: Set<string> },
) {
  const chartsUrl = process.env.CHARTS_BLOB_URL;
  if (!chartsUrl) {
    throw new Error('CHARTS_BLOB_URL missing. Set it to the charts.json URL.');
  }

  const current = await fetchPublishedCharts(chartsUrl);
  if (!current) {
    throw new Error(`Could not read published charts.`);
  }

  const previous = await loadPreviousCharts(process.env.CHARTS_PREV_BLOB_URL);

  const existing = await readForUpdate(readLiveCommentary);

  const priorDrops = await readForUpdate(readDrops);
  // Read the publish ledger before any draft too, so a failed read costs no quota.
  const priorPublishes = await readForUpdate(readPublishes);

  // Requeue invalid cards without removing them from the merge base.
  const { store: validExisting, droppedKeys } = salvageCommentaryStore(existing.value);
  if (droppedKeys.length > 0) {
    console.warn(
      `[draft] ${droppedKeys.length} invalid entr${droppedKeys.length === 1 ? 'y' : 'ies'} re-queued for drafting: ${droppedKeys.join(', ')}`,
    );
  }

  const worklist = computeWorklist({
    current,
    previous,
    commentary: validExisting,
    drops: priorDrops.value,
  });

  const grep = 'grep' in filter ? filter.grep : undefined;
  const matches = (item: WorklistItem): boolean =>
    !grep ||
    item.artist.toLowerCase().includes(grep) ||
    item.name.toLowerCase().includes(grep) ||
    item.key.toLowerCase().includes(grep);

  const selected =
    'keys' in filter
      ? worklist.filter((item) => filter.keys.has(item.key))
      : worklist.filter(matches).slice(0, filter.limit);

  console.log(`Selected ${selected.length} of ${worklist.length} worklist item(s).`);
  return { selected, existing, priorDrops, priorPublishes, movement: previous !== null };
}

export const BatchSchema = z.object({
  generatedAt: z.iso.datetime(),
  published: CommentaryStoreSchema,
  judgeCalls: z.int().nonnegative(),
  judgeFailures: z.int().nonnegative(),
  dropped: z.array(z.object({ key: z.string(), reasons: z.array(z.string()) })),
  noStatedCauseKeys: z.array(z.string()),
  answeredBy: z.record(z.string(), AnsweredBySchema),
});
type Batch = z.infer<typeof BatchSchema>;

export async function draftBatch(
  selected: WorklistItem[],
  drafter: DraftClient,
  judge: GroundingClient,
): Promise<Batch> {
  // One timestamp for the batch; every blurb is generated in this pass.
  const generatedAt = new Date().toISOString();

  const candidates: CommentaryStore = {};
  const noStatedCauseKeys: string[] = [];
  // Which models drafted and judged each key, for both ledgers (ADR-0026).
  const answeredBy: Record<string, AnsweredBy> = {};
  for (const item of selected) {
    console.log(`  drafting "${item.name}" by ${item.artist}...`);
    const result = await draftEntry(item, generatedAt, drafter);
    if (!result) {
      console.warn(`    could not draft (malformed or research failed); skipping.`);
      continue;
    }
    if (result.model) answeredBy[item.key] = { drafter: result.model };
    if (result.kind === 'no-stated-cause') {
      noStatedCauseKeys.push(item.key);
      console.log(`    no stated cause: no source says why it is moving now, so no card.`);
      continue;
    }
    const draft = result.entry;
    candidates[item.key] = draft;
    console.log(`    [${draft.claim}] tag: ${draft.tag}`);
    console.log(`    lead: ${draft.lead}`);
    if (draft.detail) console.log(`    detail: ${draft.detail}`);
    console.log(`    sources: ${draft.sources.join(', ')}`);
  }

  let judgeCalls = 0;
  const ground = (entry: Commentary) =>
    groundEntry(entry, {
      fetchSourceText,
      judge(prompt) {
        judgeCalls++;
        return judge(prompt);
      },
    });

  const { published, dropped, judgedBy } = await routeStore(candidates, { ground });
  for (const [key, judge] of Object.entries(judgedBy)) {
    answeredBy[key] = { ...answeredBy[key], judge };
  }
  for (const { key, reasons } of dropped) {
    console.warn(`Dropped "${key}": ${reasons.join('; ')}`);
  }

  const gateDrops = dropped.filter((drop) => !drop.judgeFailed);
  return {
    generatedAt,
    published,
    dropped: gateDrops,
    judgeCalls,
    judgeFailures: dropped.length - gateDrops.length,
    noStatedCauseKeys,
    answeredBy,
  };
}

export async function publishBatch(
  original: WorklistItem[],
  {
    generatedAt,
    published,
    dropped,
    judgeCalls,
    judgeFailures,
    noStatedCauseKeys,
    answeredBy,
  }: Batch,
  onWrite?: () => void,
) {
  const keys = [...Object.keys(published), ...noStatedCauseKeys, ...dropped.map(({ key }) => key)];
  if (keys.length === 0) {
    if (judgeFailures) throw new Error('Judge failed. The live store is unchanged.');
    if (original.length > 0) throw new Error('Every draft failed. The live store is unchanged.');
    console.log('Nothing to draft (worklist empty or no --grep match).');
    return;
  }

  // Both local and hosted research can outlive a concurrent publish.
  const { selected, existing, priorDrops, priorPublishes } = await selectBatch({
    keys: new Set(original.map((item) => item.key)),
  });
  if (
    new Set(keys).size !== keys.length ||
    keys.some((key) => !selected.some((item) => item.key === key))
  ) {
    throw new Error('The batch no longer matches the worklist.');
  }

  async function write(operation: Promise<string>) {
    const url = await operation;
    onWrite?.();
    return url;
  }

  const nextDrops = recordOutcomes(
    priorDrops.value,
    { dropped, publishedKeys: Object.keys(published), noStatedCauseKeys, answeredBy },
    generatedAt,
  );
  const dropsLedgerUrl = await write(uploadDrops(nextDrops, priorDrops.etag));
  console.log(`Drop ledger now ${Object.keys(nextDrops).length} key(s) -> ${dropsLedgerUrl}`);

  const survivors = Object.keys(published).length;
  const noCause = noStatedCauseKeys.length;
  if (judgeFailures && judgeFailures === judgeCalls) {
    throw new Error(
      'All judge calls failed. Only completed gate drops and no-cause outcomes were recorded.',
    );
  }
  if (survivors === 0) {
    console.log(
      `No cards published (${dropped.length} dropped by the gate, ${noCause} with no stated cause). The live store is unchanged.`,
    );
    return;
  }

  const { url, backupUrl, publishesUrl, total } = await publishStore(
    published,
    existing.value,
    { replace: false },
    {
      backupLiveStore: () => write(backupCommentary(generatedAt)),
      uploadPublishLedger: () =>
        write(
          uploadPublishes(
            recordPublishes(priorPublishes.value, Object.keys(published), answeredBy, generatedAt),
            priorPublishes.etag,
          ),
        ),
      uploadStore: (store) => write(uploadCommentary(store, existing.etag)),
    },
  );
  if (backupUrl) console.log(`Backed up current store -> ${backupUrl}`);
  console.log(`Publish ledger updated -> ${publishesUrl}`);
  console.log(
    `Published ${survivors} new blurb(s), dropped ${dropped.length}, ${noCause} with no stated cause; store now ${total} -> ${url}`,
  );
}
