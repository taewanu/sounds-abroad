import { afterEach, expect, test, vi } from 'vitest';

import { dispatchCrawl, DUPLICATE_WINDOW_HOURS } from './dispatch';

const scheduledTime = Date.UTC(2026, 0, 1, 12, 0);

function stubGitHub(recentRuns: number, dispatchStatus = 200) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) =>
    Promise.resolve(
      init?.method === 'POST'
        ? new Response(null, { status: dispatchStatus })
        : Response.json({ total_count: recentRuns, workflow_runs: [] }),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('dispatchCrawl dispatches main when no run was created inside the duplicate window', async () => {
  const fetchMock = stubGitHub(0);

  await expect(dispatchCrawl('token', scheduledTime)).resolves.toBe('dispatched');

  const [listUrl] = fetchMock.mock.calls[0];
  const since = new Date(scheduledTime - DUPLICATE_WINDOW_HOURS * 3_600_000);
  expect(new URL(listUrl).searchParams.get('created')).toBe(
    `>=${since.toISOString().replace(/\.\d{3}Z$/, '+00:00')}`,
  );
  const [dispatchUrl, init] = fetchMock.mock.calls[1];
  expect(dispatchUrl).toMatch(/\/actions\/workflows\/cron-crawl\.yml\/dispatches$/);
  expect(init?.body).toBe(JSON.stringify({ ref: 'main' }));
});

test('dispatchCrawl skips the slot when a run already exists inside the duplicate window', async () => {
  const fetchMock = stubGitHub(1);

  await expect(dispatchCrawl('token', scheduledTime)).resolves.toBe('skipped');

  expect(fetchMock).toHaveBeenCalledOnce();
});

test('dispatchCrawl throws when GitHub refuses the dispatch', async () => {
  stubGitHub(0, 403);

  await expect(dispatchCrawl('token', scheduledTime)).rejects.toThrow(/403/);
});

test.each([
  null,
  {},
  { total_count: null },
  { total_count: '0' },
  { total_count: -1 },
  { total_count: 0.5 },
])('an invalid run count stops the crawl before dispatch (%j)', async (body) => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(body));
  vi.stubGlobal('fetch', fetchMock);

  await expect(dispatchCrawl('token', scheduledTime)).rejects.toThrow(/run count/);
  expect(fetchMock).toHaveBeenCalledOnce();
});
