import { afterEach, expect, test, vi } from 'vitest';

import { getJsonSnapshot, putJson } from '../lib/object-store';
import { withCrawlLease } from './crawl-lease';

vi.mock('../lib/object-store', () => ({ getJsonSnapshot: vi.fn(), putJson: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

test('an active publisher blocks all writes from another full crawl', async () => {
  vi.mocked(getJsonSnapshot).mockResolvedValue({
    value: { id: 'other', workflow: true, until: Date.now() + 60000 },
    etag: 'current',
  });
  const run = vi.fn(async () => {});
  await expect(withCrawlLease(run)).rejects.toThrow('holds the lease');
  expect(run).not.toHaveBeenCalled();
  expect(putJson).not.toHaveBeenCalled();
});

test('a failed crawl releases only its own lease using the stored version', async () => {
  vi.mocked(getJsonSnapshot)
    .mockResolvedValueOnce({ value: null, etag: null })
    .mockImplementationOnce(async () => ({
      value: JSON.parse(vi.mocked(putJson).mock.calls[0][1]) as unknown,
      etag: 'held',
    }));
  await expect(
    withCrawlLease(async () => {
      throw new Error('failed');
    }),
  ).rejects.toThrow('failed');
  expect(putJson).toHaveBeenNthCalledWith(1, expect.any(String), expect.any(String), null);
  expect(putJson).toHaveBeenNthCalledWith(2, expect.any(String), 'null', 'held');
});

test('the serialized workflow can reclaim its expired lease without clearing a newer one', async () => {
  vi.stubEnv('GITHUB_ACTIONS', 'true');
  vi.stubEnv('GITHUB_WORKFLOW', 'Cron Crawl');
  vi.mocked(getJsonSnapshot)
    .mockResolvedValueOnce({ value: { id: 'old', workflow: true, until: 0 }, etag: 'expired' })
    .mockResolvedValueOnce({
      value: { id: 'next', workflow: true, until: Date.now() + 86400000 },
      etag: 'new',
    });
  await withCrawlLease(async () => {});
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    expect.any(String),
    'expired',
  );
});

test('an expired local lease is never taken from a potentially suspended writer', async () => {
  vi.stubEnv('GITHUB_ACTIONS', 'true');
  vi.stubEnv('GITHUB_WORKFLOW', 'Cron Crawl');
  vi.mocked(getJsonSnapshot).mockResolvedValueOnce({
    value: { id: 'local', workflow: false, until: 0 },
    etag: 'old',
  });
  await expect(withCrawlLease(async () => {})).rejects.toThrow('holds the lease');
  expect(putJson).not.toHaveBeenCalled();
});

test('cleanup failure does not mask a completed publication or its fresh heartbeat', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(getJsonSnapshot)
    .mockResolvedValueOnce({ value: null, etag: null })
    .mockRejectedValueOnce(new Error('unavailable'));
  await expect(withCrawlLease(async () => 42)).resolves.toEqual(42);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});
