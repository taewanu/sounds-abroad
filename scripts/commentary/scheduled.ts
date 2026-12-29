import type { DraftClient } from '../../src/lib/drafting';
import type { GroundingClient } from '../../src/lib/grounding';
import { assertObjectStoreEnv } from '../lib/object-store';
import {
  draftBatch,
  publishBatch,
  selectBatch,
  JudgeOutage,
  PreviousChartUnavailable,
} from './batch';
import { lockPublisher } from './publisher-lock';

export async function scheduledRun(args: string[], draft: DraftClient, judge: GroundingClient) {
  const report = {
    status: 'configuration',
    selected: 0,
    draftFailures: 0,
    judgeCalls: 0,
    judgeFailures: 0,
    dropped: 0,
    deferred: 0,
    noCause: 0,
    published: 0,
    writes: 0,
  };
  try {
    if (args.length || !process.env.CHARTS_BLOB_URL) return report;
    assertObjectStoreEnv('Configure the local publisher.');
    report.status = 'lock';
    using _lock = lockPublisher();
    report.status = 'selection';
    const options = { requireConfiguredPrevious: true, onWrite: () => report.writes++ };
    const { selected } = await selectBatch({ limit: 5 }, options);
    report.selected = selected.length;
    report.status = 'research';
    const batch = await draftBatch(selected, draft, judge);
    report.judgeCalls = batch.judgeCalls;
    report.judgeFailures = batch.judgeFailures;
    report.dropped = batch.dropped.length;
    report.deferred = batch.sourceLimitedKeys.length;
    report.noCause = batch.noStatedCauseKeys.length;
    report.draftFailures = batch.draftFailures;
    if (report.selected && report.draftFailures + report.judgeFailures === report.selected) {
      return report;
    }
    report.status = 'publication';
    await publishBatch(selected, batch, options);
    report.published = Object.keys(batch.published).length;
    report.status = 'release';
  } catch (error) {
    if (error instanceof PreviousChartUnavailable) report.status = 'previous';
    if (error instanceof JudgeOutage) report.status = 'partial';
    return report;
  }
  report.status = report.draftFailures || report.judgeFailures ? 'partial' : 'ok';
  return report;
}
