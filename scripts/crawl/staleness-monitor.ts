import type * as Sentry from '@sentry/node';

import { PlaylistContractError } from './run';

export const CRAWL_MONITOR_SLUG = 'charts-crawl';

// A heartbeat on an interval schedule: Sentry counts the interval from the last
// successful check-in, so it pages only once no crawl has succeeded for that long.
export const crawlMonitorConfig = {
  schedule: { type: 'interval', value: 15, unit: 'hour' },
  // Sent explicitly because an upsert keeps any field it omits, and the old
  // crontab monitor stored a 150-minute margin.
  checkinMargin: 1,
} as const;

export async function crawlWithHeartbeat(
  crawlAndPublish: () => Promise<void>,
  sentry: Pick<typeof Sentry, 'captureCheckIn' | 'captureException'>,
): Promise<void> {
  const checkIn = () =>
    sentry.captureCheckIn({ monitorSlug: CRAWL_MONITOR_SLUG, status: 'ok' }, crawlMonitorConfig);
  try {
    await crawlAndPublish();
    checkIn();
  } catch (err) {
    // The heartbeat only tracks staleness, so a failure must reach Sentry as its own event.
    // A playlist contract break is thrown after the charts are published, so they are fresh.
    if (err instanceof PlaylistContractError) checkIn();
    sentry.captureException(err);
    throw err;
  }
}
