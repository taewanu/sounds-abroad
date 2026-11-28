export const CRAWL_MONITOR_SLUG = 'charts-crawl';

// A heartbeat on an interval schedule: Sentry counts the interval from the last
// successful check-in, so it pages only once no crawl has succeeded for that long.
export const crawlMonitorConfig = {
  schedule: { type: 'interval', value: 15, unit: 'hour' },
  // Sent explicitly because an upsert keeps any field it omits, and the old
  // crontab monitor stored a 150-minute margin.
  checkinMargin: 1,
} as const;
