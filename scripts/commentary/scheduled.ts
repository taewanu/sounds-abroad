import type { ChartFile } from '../../src/lib/chart-schema';
import { DEFAULT_LANG, commentaryKey, isBakeable } from '../../src/lib/commentary-store';
import type { DraftClient } from '../../src/lib/drafting';
import type { GroundingClient } from '../../src/lib/grounding';
import {
  draftBatch,
  publishBatch,
  selectBatch,
  JudgeOutage,
  PreviousChartUnavailable,
  StaleBatch,
} from './batch';
import { assertPublisherConfiguration } from './publisher-config';
import { lockPublisher } from './publisher-lock';
import { parseRunLimit } from './schedule-config';

function publishedCoverage(current: ChartFile) {
  const keys = new Set<string>();
  const texts = new Set<string>();
  let topTenMarkets = 0;
  let topTenRows = 0;
  const snapshotAt = new Date(current.lastUpdated);
  for (const country of Object.values(current.countries)) {
    if (!country.valid) continue;
    const rows = country.localGem ? [...country.tracks, country.localGem] : country.tracks;
    let hasTopTen = false;
    for (const [index, row] of rows.entries()) {
      const key = commentaryKey(DEFAULT_LANG, row.artist, row.name);
      const card = row.commentary;
      if (!card || !isBakeable(card, snapshotAt)) continue;
      keys.add(key);
      texts.add(JSON.stringify([card.lead, card.detail ?? '', card.tag]));
      if (index < country.tracks.length && row.rank <= 10) {
        topTenRows++;
        hasTopTen = true;
      }
    }
    if (hasTopTen) topTenMarkets++;
  }
  return {
    snapshotAt: current.lastUpdated,
    keys: keys.size,
    distinctTexts: texts.size,
    topTenMarkets,
    topTenRows,
  };
}

export async function scheduledRun(args: string[], draft: DraftClient, judge: GroundingClient) {
  const report = {
    status: 'configuration',
    startedAt: new Date().toISOString(),
    limit: 0,
    eligible: 0,
    coverage: null as ReturnType<typeof publishedCoverage> | null,
    selected: 0,
    draftFailures: 0,
    judgeCalls: 0,
    repairCalls: 0,
    repairFailures: 0,
    judgeFailures: 0,
    dropped: 0,
    deferred: 0,
    noCause: 0,
    published: 0,
    stale: 0,
    writes: 0,
  };
  try {
    const limit = parseRunLimit(args);
    if (limit === null || !process.env.CHARTS_BLOB_URL) return report;
    report.limit = limit;
    assertPublisherConfiguration();
    report.status = 'lock';
    using _lock = lockPublisher();
    report.status = 'selection';
    const options = { requireConfiguredPrevious: true, onWrite: () => report.writes++ };
    const { selected, eligible, current } = await selectBatch({ limit }, options);
    report.eligible = eligible;
    report.coverage = publishedCoverage(current);
    report.selected = selected.length;
    report.status = 'research';
    const batch = await draftBatch(selected, draft, judge);
    report.judgeCalls = batch.judgeCalls;
    report.repairCalls = batch.repairCalls;
    report.repairFailures = batch.repairFailures;
    report.judgeFailures = batch.judgeFailures;
    report.dropped = batch.dropped.length;
    report.deferred = batch.sourceLimitedKeys.length;
    report.noCause = batch.noStatedCauseKeys.length;
    report.draftFailures = batch.draftFailures;
    if (report.selected && report.draftFailures + report.judgeFailures === report.selected) {
      return report;
    }
    report.status = 'publication';
    const outcome = await publishBatch(selected, batch, options);
    report.published = outcome.published;
    report.stale = outcome.stale;
    report.status = 'release';
  } catch (error) {
    if (error instanceof PreviousChartUnavailable) report.status = 'previous';
    if (error instanceof JudgeOutage) report.status = 'partial';
    if (error instanceof StaleBatch) {
      report.status = 'partial';
      report.stale = error.stale;
    }
    return report;
  }
  report.status =
    report.draftFailures || report.judgeFailures || report.repairFailures || report.stale
      ? 'partial'
      : 'ok';
  return report;
}
