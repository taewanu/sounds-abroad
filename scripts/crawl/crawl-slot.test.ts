import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { crawlSlotTime } from './crawl-slot';
import { retainedCodesAt } from './market-plan';

const started = new Date('2026-01-01T12:17:00Z');
const created = '2026-01-01T11:17:00Z';

beforeEach(() => {
  vi.stubEnv('GITHUB_REPOSITORY', 'owner/repo');
  vi.stubEnv('GITHUB_RUN_ID', '123');
  vi.setSystemTime(started);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('a delayed runner uses the batch assigned when the workflow was created', async () => {
  const fetchRun = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ created_at: created, run_started_at: started }));
  const sleep = vi.fn(async () => {});
  const slot = await crawlSlotTime(sleep);
  expect(fetchRun.mock.calls[0][0]).toBe(
    'https://api.github.com/repos/owner/repo/actions/runs/123',
  );
  expect(sleep).toHaveBeenCalledOnce();
  expect(retainedCodesAt(slot)).toEqual(retainedCodesAt(new Date(created)));
  expect(retainedCodesAt(slot)).not.toEqual(retainedCodesAt(started));
});

test('a local run uses its start time without requesting workflow metadata', async () => {
  vi.stubEnv('GITHUB_RUN_ID', undefined);
  const fetchRun = vi.spyOn(globalThis, 'fetch');
  expect(await crawlSlotTime(async () => {})).toEqual(started);
  expect(fetchRun).not.toHaveBeenCalled();
});

test.each([new Response(null, { status: 403 }), Response.json({ created_at: 'bad' })])(
  'unavailable or invalid metadata logs the fallback and keeps the crawl running',
  async (response) => {
    const fetchRun = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await crawlSlotTime(async () => {})).toEqual(started);
    expect(fetchRun).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
  },
);
