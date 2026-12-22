import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { CHARTS, CODE_BR } from '@/lib/__fixtures__';
import { ChartPartFetchError, ChartPartValidationError, fetchSongsTail } from '@/lib/chart-parts';
import { EXPANSION_COUNTRIES } from '@/lib/expansion-countries';

import { readSongsTail } from './route';

vi.mock('@/lib/chart-parts', async () => {
  const actual = await vi.importActual<typeof import('@/lib/chart-parts')>('@/lib/chart-parts');
  return { ...actual, fetchSongsTail: vi.fn() };
});

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));

const fetchSongsTailMock = vi.mocked(fetchSongsTail);

const CHARTS_URL = 'https://data.test/charts/v1/charts.json';
const COUNTRY = CODE_BR;

const songsTailFile = {
  code: COUNTRY,
  lastUpdated: '2026-07-21T00:00:00.000Z',
  tracks: [
    {
      rank: 26,
      name: 'A Song',
      artist: 'An Artist',
      previewUrl: null,
      artworkUrl: 'https://art.test/a.jpg',
      appleUrl: 'https://music.apple.com/br/song/a/1',
      spotifyUrl: 'https://open.spotify.com/track/a1',
    },
  ],
};

function makeReq(): Request {
  return new Request(`http://test/api/songs/${COUNTRY}`);
}

function params(cc: string) {
  return { params: Promise.resolve({ cc }) };
}

beforeEach(() => {
  process.env.CHARTS_BLOB_URL = CHARTS_URL;
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...CHARTS, lastUpdated: songsTailFile.lastUpdated }))
      .mockResolvedValueOnce(new Response(null, { status: 404 })),
  );
});

afterEach(() => {
  delete process.env.CHARTS_BLOB_URL;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test('the response identifies the publication even when the deeper file predates it', async () => {
  const olderFile = { ...songsTailFile, lastUpdated: '2026-07-20T00:00:00.000Z' };
  fetchSongsTailMock.mockResolvedValue(olderFile);

  const res = await readSongsTail(makeReq(), params(COUNTRY));

  expect(res.status).toBe(200);
  expect(res.headers.get('x-chart-published-at')).toBe(
    String(Date.parse(songsTailFile.lastUpdated)),
  );
  await expect(res.json()).resolves.toEqual(olderFile);
  expect(fetchSongsTailMock).toHaveBeenCalledWith(CHARTS_URL, COUNTRY, undefined);
});

test('only live rankings identify the publication when another market recovers', async () => {
  const recovered = EXPANSION_COUNTRIES[0].code;
  const country = {
    ...CHARTS.countries[COUNTRY],
    tracks: Array.from({ length: 25 }, (_, i) => ({
      ...CHARTS.countries[COUNTRY].tracks[0],
      rank: i + 1,
    })),
  };
  const chart = {
    lastUpdated: songsTailFile.lastUpdated,
    countries: { [COUNTRY]: country, [recovered]: country },
  };
  const versions = {
    [COUNTRY]: '00000000-0000-4000-8000-000000000001',
    [recovered]: { recover: null, publishedAt: Date.parse(chart.lastUpdated) - 1000 },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string) => Response.json(address === CHARTS_URL ? chart : versions)),
  );
  fetchSongsTailMock.mockImplementation(async (_, code) =>
    code === COUNTRY
      ? songsTailFile
      : { code, lastUpdated: '2026-07-20T00:00:00.000Z', tracks: [] },
  );

  const live = await readSongsTail(makeReq(), params(COUNTRY));
  const fallback = await readSongsTail(makeReq(), params(recovered));
  expect(live.status).toBe(200);
  expect(fallback.status).toBe(200);
  expect(live.headers.get('x-chart-published-at')).toBe(String(Date.parse(chart.lastUpdated)));
  expect(fallback.headers.has('x-chart-published-at')).toBe(false);
});

test('an invalid summary hides an older file even when deeper rows remain in storage', async () => {
  const country = { ...CHARTS.countries[COUNTRY], valid: false };
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...CHARTS, countries: { [COUNTRY]: country } }))
      .mockResolvedValueOnce(new Response(null, { status: 404 })),
  );
  fetchSongsTailMock.mockResolvedValue(songsTailFile);
  const res = await readSongsTail(makeReq(), params(COUNTRY));
  expect(res.status).toBe(404);
  expect(fetchSongsTailMock).not.toHaveBeenCalled();
});

test('a newer file cannot extend an older published chart', async () => {
  fetchSongsTailMock.mockResolvedValue({
    ...songsTailFile,
    lastUpdated: '2026-07-21T00:00:01.000Z',
  });
  const res = await readSongsTail(makeReq(), params(COUNTRY));
  expect(res.status).toBe(404);
  expect(res.headers.get('cache-control')).toBe('no-store');
});

test('caches an absent tail for as long as a present one', async () => {
  fetchSongsTailMock.mockRejectedValue(new ChartPartFetchError(COUNTRY, 404, 'missing'));

  const res = await readSongsTail(makeReq(), params(COUNTRY));

  expect(res.status).toBe(404);
  expect(res.headers.get('cache-control')).toBe('public, max-age=60');
});

test.each([
  [
    'timeout',
    async () => {
      throw new DOMException('timeout', 'TimeoutError');
    },
  ],
  ['invalid JSON', async () => new Response('{')],
  ['missing file', async () => new Response(null, { status: 404 })],
  ['invalid version', async () => Response.json({ [COUNTRY]: 'bad' })],
  ['missing entry', async () => Response.json({})],
] as const)('release metadata failure returns a retryable gateway error (%s)', async (_, read) => {
  const chart = {
    ...CHARTS,
    countries: {
      [COUNTRY]: CHARTS.countries[COUNTRY],
      [EXPANSION_COUNTRIES[0].code]: CHARTS.countries[COUNTRY],
    },
  };
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(chart))
      .mockImplementationOnce(read)
      .mockResolvedValueOnce(new Response(null, { status: 404 })),
  );
  const response = await readSongsTail(makeReq(), params(COUNTRY));
  expect(response.status).toBe(502);
  expect(response.headers.get('cache-control')).toBe('no-store');
  await expect(response.json()).resolves.toEqual({ error: 'upstream failed' });
  expect(fetchSongsTailMock).not.toHaveBeenCalled();
});

test('reports an upstream server error as a bad gateway', async () => {
  fetchSongsTailMock.mockRejectedValue(new ChartPartFetchError(COUNTRY, 500, 'upstream exploded'));

  const res = await readSongsTail(makeReq(), params(COUNTRY));

  expect(res.status).toBe(502);
  expect(res.headers.get('cache-control')).toBe('no-store');
});

test('reports a payload that fails validation as a bad gateway', async () => {
  fetchSongsTailMock.mockRejectedValue(new ChartPartValidationError(COUNTRY, [], 'bad shape'));

  const res = await readSongsTail(makeReq(), params(COUNTRY));

  expect(res.status).toBe(502);
  expect(res.headers.get('cache-control')).toBe('no-store');
});

test('rejects a malformed country code without reaching the store', async () => {
  const res = await readSongsTail(makeReq(), params('not-a-code'));

  expect(res.status).toBe(400);
  expect(res.headers.get('cache-control')).toBe('public, max-age=60');
  expect(fetchSongsTailMock).not.toHaveBeenCalled();
});

test('fails loudly when the charts location is not configured', async () => {
  delete process.env.CHARTS_BLOB_URL;

  const res = await readSongsTail(makeReq(), params(COUNTRY));

  expect(res.status).toBe(500);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(fetchSongsTailMock).not.toHaveBeenCalled();
});

test('lets an unrecognized failure through rather than reporting it as upstream', async () => {
  fetchSongsTailMock.mockRejectedValue(new Error('something else'));

  await expect(readSongsTail(makeReq(), params(COUNTRY))).rejects.toThrow('something else');
});
