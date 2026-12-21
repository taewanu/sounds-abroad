// @vitest-environment node
import * as Sentry from '@sentry/node';
import { afterEach, expect, test, vi } from 'vitest';

import { observeCheckIns } from './check-in-transport';
import { crawlWithHeartbeat } from './staleness-monitor';

afterEach(async () => {
  await Sentry.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test('an invalid monitor address warns without logging its contents', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'invalid private address');
  await import('./sentry-init');
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('monitoring is disabled'));
  expect(JSON.stringify([warn.mock.calls, error.mock.calls])).not.toContain(
    'invalid private address',
  );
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
