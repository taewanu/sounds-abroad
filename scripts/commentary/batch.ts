import type { Commentary } from '../../src/lib/chart-schema';
import type { CommentaryStore } from '../../src/lib/commentary-store';
import type { DraftClient } from '../../src/lib/drafting';
import type { GroundingClient } from '../../src/lib/grounding';
import { fetchPublishedCharts } from '../crawl/published-charts';
import { draftEntry } from './draft';
import { recordOutcomes, type AnsweredBy } from './drops';
import { salvageCommentaryStore } from './fetch-commentary';
import { readDrops } from './fetch-drops';
import { fetchSourceText, groundEntry } from './ground';
import { loadPreviousCharts } from './previous-charts';
import { publishStore } from './publish-store';
import { preparePublication, readPublishes, uploadPublishes } from './publishes';
import { readForUpdate } from './read-for-update';
import { repairWithCodex } from './repair';
import { routeStore } from './route';
import { backupCommentary, readLiveCommentary, uploadCommentary } from './upload-commentary';
import { uploadDrops } from './upload-drops';
import { computeWorklist, type WorklistItem } from './worklist';

export class JudgeOutage extends Error {}
export class PreviousChartUnavailable extends Error {}
export class StaleBatch extends Error {
  readonly stale: number;

  constructor(stale: number) {
    super('The batch no longer matches the worklist.');
    this.stale = stale;
  }
}

interface BatchOptions {
  requireConfiguredPrevious?: boolean;
  onWrite?: () => void;
}

export async function selectBatch(
  filter: { limit: number; grep?: string } | { keys: Set<string> },
  options: BatchOptions = {},
) {
  const chartsUrl = process.env.CHARTS_BLOB_URL;
  if (!chartsUrl) {
    throw new Error('CHARTS_BLOB_URL missing. Set it to the charts.json URL.');
  }

  const current = await fetchPublishedCharts(chartsUrl);
  if (!current) {
    throw new Error(`Could not read published charts.`);
  }

  const previousUrl = process.env.CHARTS_PREV_BLOB_URL;
  const previous = await loadPreviousCharts(previousUrl);
  if (options.requireConfiguredPrevious && previousUrl && !previous) {
    throw new PreviousChartUnavailable();
  }

  const existing = await readForUpdate(readLiveCommentary);

  const priorDrops = await readForUpdate(readDrops);
  // Read the ledger before spending quota on drafts that cannot be published.
  const priorPublishes = await readForUpdate(readPublishes);

  const { store: validExisting, droppedKeys } = salvageCommentaryStore(existing.value);
  if (droppedKeys.length > 0) {
    console.warn(
      `[draft] ${droppedKeys.length} invalid entr${droppedKeys.length === 1 ? 'y' : 'ies'} re-queued for drafting: ${droppedKeys.join(', ')}`,
    );
  }

  const grep = 'grep' in filter ? filter.grep : undefined;
  const matches = (item: WorklistItem): boolean =>
    !grep ||
    item.artist.toLowerCase().includes(grep) ||
    item.name.toLowerCase().includes(grep) ||
    item.key.toLowerCase().includes(grep);

  const worklist = computeWorklist({
    current,
    previous,
    commentary: validExisting,
    drops: priorDrops.value,
    include: matches,
  });

  const selected =
    'keys' in filter
      ? worklist.filter((item) => filter.keys.has(item.key))
      : worklist.slice(0, filter.limit);

  console.log(`Selected ${selected.length} of ${worklist.length} worklist item(s).`);
  return { selected, eligible: worklist.length, current, existing, priorDrops, priorPublishes };
}

export async function draftBatch(
  selected: WorklistItem[],
  drafter: DraftClient,
  judge: GroundingClient,
) {
  const generatedAt = new Date().toISOString();

  let draftFailures = 0;
  const candidates: CommentaryStore = {};
  const noStatedCauseKeys: string[] = [];
  const answeredBy: Record<string, AnsweredBy> = {};
  for (const item of selected) {
    console.log(`  drafting "${item.name}" by ${item.artist}...`);
    const result = await draftEntry(item, generatedAt, drafter);
    if (!result) {
      draftFailures++;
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
  const ground = (entry: Commentary, trackKey: string) =>
    groundEntry(
      entry,
      {
        fetchSourceText,
        judge(prompt) {
          judgeCalls++;
          return judge(prompt);
        },
      },
      trackKey,
    );

  const { published, dropped, judgedBy, repairCalls, repairFailures } = await routeStore(
    candidates,
    {
      ground,
      repair: repairWithCodex,
    },
  );
  for (const [key, judge] of Object.entries(judgedBy)) {
    answeredBy[key] = { ...answeredBy[key], judge };
  }
  for (const { key, reasons } of dropped) {
    console.warn(`Dropped "${key}": ${reasons.join('; ')}`);
  }

  const gateDrops = dropped.filter((drop) => !drop.judgeFailed && !drop.sourceLimited);
  return {
    generatedAt,
    published,
    dropped: gateDrops,
    draftFailures,
    judgeCalls,
    repairCalls,
    repairFailures,
    judgeFailures: dropped.filter((drop) => drop.judgeFailed).length,
    sourceLimitedKeys: dropped.filter((drop) => drop.sourceLimited).map(({ key }) => key),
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
    sourceLimitedKeys,
    noStatedCauseKeys,
    answeredBy,
  }: Awaited<ReturnType<typeof draftBatch>>,
  options: BatchOptions = {},
) {
  const keys = [
    ...Object.keys(published),
    ...sourceLimitedKeys,
    ...noStatedCauseKeys,
    ...dropped.map(({ key }) => key),
  ];
  if (keys.length === 0) {
    if (judgeFailures) throw new Error('Judge failed. The live store is unchanged.');
    if (original.length > 0) throw new Error('Every draft failed. The live store is unchanged.');
    console.log('Nothing to draft (worklist empty or no --grep match).');
    return { published: 0, stale: 0 };
  }

  const originalKeys = new Set(original.map((item) => item.key));
  if (new Set(keys).size !== keys.length || keys.some((key) => !originalKeys.has(key))) {
    throw new Error('The outcomes do not match the original selection.');
  }
  // A crawl or another publisher can make individual keys ineligible during research.
  const { selected, existing, priorDrops, priorPublishes } = await selectBatch(
    { keys: originalKeys },
    options,
  );
  const eligible = new Set(selected.map(({ key }) => key));
  const stale = keys.filter((key) => !eligible.has(key)).length;
  if (stale === keys.length) throw new StaleBatch(stale);
  const eligiblePublished = Object.fromEntries(
    Object.entries(published).filter(([key]) => eligible.has(key)),
  );
  const eligibleDropped = dropped.filter(({ key }) => eligible.has(key));
  const eligibleNoCause = noStatedCauseKeys.filter((key) => eligible.has(key));
  const eligibleDeferred = sourceLimitedKeys.filter((key) => eligible.has(key));
  if (stale) console.log(`Skipped ${stale} outcomes that no longer match the worklist.`);

  async function write(operation: Promise<string>) {
    const url = await operation;
    options.onWrite?.();
    return url;
  }

  const nextDrops = recordOutcomes(
    priorDrops.value,
    {
      dropped: eligibleDropped,
      publishedKeys: Object.keys(eligiblePublished),
      noStatedCauseKeys: eligibleNoCause,
      sourceDeferral: { keys: eligibleDeferred, at: new Date().toISOString() },
      answeredBy,
    },
    generatedAt,
  );
  const dropsLedgerUrl = await write(uploadDrops(nextDrops, priorDrops.etag));
  console.log(`Drop ledger now ${Object.keys(nextDrops).length} key(s) -> ${dropsLedgerUrl}`);

  const survivors = Object.keys(eligiblePublished).length;
  const noCause = eligibleNoCause.length;
  if (judgeFailures && judgeFailures === judgeCalls) {
    throw new JudgeOutage('All judge calls failed. Other completed outcomes were recorded.');
  }
  if (survivors === 0) {
    console.log(
      `No cards published (${eligibleDropped.length} dropped by the gate, ${eligibleDeferred.length} deferred, ${noCause} with no stated cause). The live store is unchanged.`,
    );
    return { published: 0, stale };
  }

  const { cards, ledger } = preparePublication(
    priorPublishes.value,
    eligiblePublished,
    answeredBy,
    generatedAt,
  );
  const { url, backupUrl, publishesUrl, total } = await publishStore(
    cards,
    existing.value,
    { replace: false },
    {
      backupLiveStore: () => write(backupCommentary(generatedAt)),
      uploadPublishLedger: () => write(uploadPublishes(ledger, priorPublishes.etag)),
      uploadStore: (store) => write(uploadCommentary(store, existing.etag)),
    },
  );
  if (backupUrl) console.log(`Backed up current store -> ${backupUrl}`);
  console.log(`Publish ledger updated -> ${publishesUrl}`);
  console.log(
    `Published ${survivors} new blurb(s), dropped ${eligibleDropped.length}, ${eligibleDeferred.length} deferred, ${noCause} with no stated cause; store now ${total} -> ${url}`,
  );
  return { published: survivors, stale };
}
