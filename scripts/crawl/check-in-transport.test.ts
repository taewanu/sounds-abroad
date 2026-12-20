// @vitest-environment node
import * as Sentry from '@sentry/node';
import { afterEach, expect, test, vi } from 'vitest';

import { observeCheckIns } from './check-in-transport';
import { crawlWithHeartbeat } from './staleness-monitor';

afterEach(async () => {
  await Sentry.close();
  vi.restoreAllMocks();
});

test.each([
  [200, 'accepted'],
  [429, 'HTTP 429'],
  [undefined, 'no response'],
  ['offline', 'during transport'],
] as const)(
  'reports check-in delivery independently of chart publication (%s)',
  async (status, message) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Sentry.init({
      dsn: 'https://public@example.invalid/1',
      defaultIntegrations: false,
      transport: () =>
        observeCheckIns({
          flush: async () => true,
          send: async () => {
            if (status === 'offline') throw new Error('private detail');
            return { statusCode: status };
          },
        }),
    });
    await crawlWithHeartbeat(async () => {}, Sentry);
    await Sentry.flush(1000);
    const reporter = status === 200 ? log : warn;
    expect(reporter).toHaveBeenCalledWith(expect.stringContaining(message));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('private detail'));
  },
);
