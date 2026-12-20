import { afterEach, expect, test, vi } from 'vitest';

import { getJsonSnapshot, putJson } from '../lib/object-store';
import { withCrawlLease } from './crawl-lease';

vi.mock('../lib/object-store', () => ({ getJsonSnapshot: vi.fn(), putJson: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

test('an active publisher blocks all writes from another full crawl', async () => {
  vi.mocked(getJsonSnapshot).mockResolvedValue({
    value: { id: 'other', until: Date.now() + 60000 },
    etag: 'current',
  });
  const run = vi.fn(async () => {});
  await expect(withCrawlLease(run)).rejects.toThrow('already running');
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

test('a suspended writer cannot keep publishing or clear a newer lease', async () => {
  vi.useFakeTimers();
  vi.mocked(getJsonSnapshot)
    .mockResolvedValueOnce({ value: { id: 'old', until: 0 }, etag: 'expired' })
    .mockResolvedValueOnce({ value: { id: 'next', until: Date.now() + 86400000 }, etag: 'new' });
  await expect(
    withCrawlLease(async (check) => {
      vi.advanceTimersByTime(3 * 3600000);
      check();
    }),
  ).rejects.toThrow('expired');
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    expect.any(String),
    expect.any(String),
    'expired',
  );
});
