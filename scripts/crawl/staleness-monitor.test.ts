import { expect, test, vi } from 'vitest';

import { CacheHeadroomError, PlaylistContractError } from './run';
import { CRAWL_MONITOR_SLUG, crawlMonitorConfig, crawlWithHeartbeat } from './staleness-monitor';

function stubSentry() {
  return { captureCheckIn: vi.fn(), captureException: vi.fn() };
}

test('crawlWithHeartbeat checks in once and reports nothing when the crawl publishes', async () => {
  const sentry = stubSentry();

  await crawlWithHeartbeat(() => Promise.resolve(), sentry);

  expect(sentry.captureCheckIn).toHaveBeenCalledExactlyOnceWith(
    { monitorSlug: CRAWL_MONITOR_SLUG, status: 'ok' },
    crawlMonitorConfig,
  );
  expect(sentry.captureException).not.toHaveBeenCalled();
});

test('crawlWithHeartbeat reports and rethrows without checking in when the crawl fails before publishing', async () => {
  const sentry = stubSentry();
  const failure = new Error('feed unreachable');

  await expect(crawlWithHeartbeat(() => Promise.reject(failure), sentry)).rejects.toBe(failure);

  expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(failure);
  expect(sentry.captureCheckIn).not.toHaveBeenCalled();
});

test.each([
  ['a playlist contract break', new PlaylistContractError(10, 9)],
  ['a chart file past its headroom target', new CacheHeadroomError(2_097_152)],
])(
  'crawlWithHeartbeat checks in, reports and rethrows %s, which follows the publish',
  async (_, fault) => {
    const sentry = stubSentry();

    await expect(crawlWithHeartbeat(() => Promise.reject(fault), sentry)).rejects.toBe(fault);

    expect(sentry.captureCheckIn).toHaveBeenCalledOnce();
    expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(fault);
  },
);
