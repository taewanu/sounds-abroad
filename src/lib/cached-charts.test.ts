import { connection } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';

import { serveCharts, revalidate } from '../app/api/charts/route';
import { CHARTS, CODE_US } from './__fixtures__';
import { MUSIC_CHARTS_TAG } from './cache-tags';
import { cachedCharts, cachedSongsTail, songSource, UnpublishedTail } from './cached-charts';
import { ChartFileSchema } from './chart-schema';
import { COUNTRIES } from './countries';
import { EXPANSION_COUNTRIES } from './expansion-countries';
import { countryGem } from './select-gem';

vi.mock('next/server', () => ({ connection: vi.fn() }));
const cacheOptions = vi.hoisted(() => ({}));
const tailWrite = vi.hoisted(() => vi.fn());
const cacheWrite = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({
  unstable_cache: (
    fn: (...args: unknown[]) => Promise<unknown>,
    keys: string[],
    options: object,
  ) => {
    const tail = keys[0] === 'published-song-tail';
    if (!tail) Object.assign(cacheOptions, options);
    return async (...args: unknown[]) => {
      const value = await fn(...args);
      if (tail) tailWrite();
      else cacheWrite();
      return value;
    };
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  cacheWrite.mockClear();
  tailWrite.mockClear();
  vi.mocked(connection).mockClear();
  vi.unstubAllEnvs();
});

test('a corrected song file at the same URL can fill the cache after a rejected response', async () => {
  const url = 'https://data.example.com/charts/v1/charts.json';
  const lastUpdated = CHARTS.lastUpdated;
  const valid = { code: CODE_US, lastUpdated, tracks: [] };
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(
      Response.json({ ...valid, lastUpdated: new Date(Date.parse(lastUpdated) + 1).toISOString() }),
    )
    .mockResolvedValueOnce(Response.json(valid));
  vi.stubGlobal('fetch', request);
  const read = () => cachedSongsTail(url, CODE_US, undefined, Date.parse(lastUpdated));
  await expect(read()).rejects.toMatchObject({ name: 'ChartPartValidationError' });
  await expect(read()).rejects.toBeInstanceOf(UnpublishedTail);
  expect(tailWrite).not.toHaveBeenCalled();
  await expect(read()).resolves.toEqual(valid);
  expect(tailWrite).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    new URL('songs/' + CODE_US + '.json', url).href,
    expect.objectContaining({ cache: 'no-store' }),
  );
});

test('the packed cache follows the route fallback and refresh tag', () => {
  expect(cacheOptions).toEqual({
    revalidate,
    tags: [MUSIC_CHARTS_TAG],
  });
});

test('staged rows fill only missing countries and a complete refresh stops reading them', async () => {
  const [existing] = EXPANSION_COUNTRIES;
  const chart = CHARTS.countries[CODE_US];
  const live = {
    ...CHARTS,
    countries: { ...CHARTS.countries, [existing.code]: { ...chart, name: 'Current' } },
  };
  const initial = {
    ...CHARTS,
    countries: Object.fromEntries(EXPANSION_COUNTRIES.map(({ code }) => [code, chart])),
  };
  const versions = Object.fromEntries(
    COUNTRIES.map(({ code }) => [code, '00000000-0000-4000-8000-000000000001']),
  );
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(live))
    .mockResolvedValueOnce(
      Response.json(
        Object.fromEntries(Object.keys(live.countries).map((code) => [code, versions[code]])),
      ),
    )
    .mockResolvedValueOnce(Response.json(initial));
  vi.stubGlobal('fetch', request);
  const url = 'https://data.example.com/charts/v1/charts.json';
  const first = await cachedCharts(url);
  expect(first.countries[existing.code].name).toBe('Current');
  expect(Object.keys(first.countries)).toHaveLength(COUNTRIES.length);
  expect(request).toHaveBeenNthCalledWith(
    3,
    'https://data.example.com/charts/v1/catalog/initial.json',
    expect.objectContaining({ cache: 'no-store' }),
  );
  request
    .mockResolvedValueOnce(Response.json(first))
    .mockResolvedValueOnce(Response.json(versions));
  expect(await cachedCharts(url)).toEqual(first);
  expect(request).toHaveBeenCalledTimes(5);
});

test.each([404, 503])(
  'a staging response of %i keeps the published chart readable',
  async (status) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(CHARTS))
        .mockResolvedValueOnce(new Response(null, { status })),
    );
    const live = await cachedCharts('https://data.example.com/charts/v1/charts.json');
    expect(live.countries[CODE_US]).toEqual(CHARTS.countries[CODE_US]);
  },
);
test('unavailable release metadata leaves the published summary readable without caching it', async () => {
  const [market] = EXPANSION_COUNTRIES;
  const chart = { ...CHARTS, countries: { [market.code]: CHARTS.countries[CODE_US] } };
  const url = 'https://data.example.com/charts/v1/charts.json';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string) =>
      address === url ? Response.json(chart) : new Response(null, { status: 503 }),
    ),
  );
  const summary = await cachedCharts(url);
  expect(summary.countries[market.code]).toEqual(chart.countries[market.code]);
  expect(cacheWrite).not.toHaveBeenCalled();
  expect(connection).toHaveBeenCalled();
});

test('a missing live chart cannot be replaced with staged rows', async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', request);
  await expect(
    cachedCharts('https://data.example.com/charts/v1/charts.json'),
  ).rejects.toMatchObject({ status: 404 });
  expect(request).toHaveBeenCalledOnce();
});

test('a staged deep row changes exclusivity and the gem before the first scheduled refresh', async () => {
  const [market] = EXPANSION_COUNTRIES;
  const country = CHARTS.countries[CODE_US];
  const [first, second] = country.tracks;
  const live = {
    lastUpdated: CHARTS.lastUpdated,
    countries: {
      [CODE_US]: {
        ...country,
        tracks: [
          { ...first, spread: 1 },
          { ...second, spread: 1 },
        ],
      },
    },
  };
  const top = Array.from({ length: 25 }, (_, i) => ({
    ...first,
    rank: i + 1,
    appleUrl: `https://music.apple.com/${market.code}/album/a/1?i=${i + 1}`,
  }));
  const staged = {
    lastUpdated: live.lastUpdated,
    countries: { [market.code]: { name: market.name, valid: true, tracks: top } },
  };
  const tail = {
    code: market.code,
    lastUpdated: live.lastUpdated,
    tracks: [
      {
        ...first,
        rank: 26,
        spread: 1,
        appleUrl: first.appleUrl.replace('/' + CODE_US + '/', '/' + market.code + '/'),
      },
    ],
  };
  const url = 'https://data.example.com/charts/v1/charts.json';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string) =>
      Response.json(address === url ? live : address.endsWith('initial.json') ? staged : tail),
    ),
  );
  const combined = await cachedCharts(url);
  expect(combined.countries[CODE_US].tracks[0].spread).toBe(2);
  expect(countryGem(combined.countries[CODE_US])?.gem.rank).toBe(2);
  expect(combined.countries[market.code].tracks).toHaveLength(25);
  expect((await songSource(url, market.code))?.spread).toEqual([2]);
});

test('a failed initial tail read leaves top songs available and recovers on the next request', async () => {
  const [market] = EXPANSION_COUNTRIES;
  const country = CHARTS.countries[CODE_US];
  const tracks = Array.from({ length: 25 }, (_, i) => ({ ...country.tracks[0], rank: i + 1 }));
  const initial = { ...CHARTS, countries: { [market.code]: { ...country, tracks } } };
  const url = 'https://data.example.com/charts/v1/charts.json';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string) => {
      if (address === url) return Response.json(CHARTS);
      if (address.endsWith('initial.json')) return Response.json(initial);
      return new Response(null, { status: 503 });
    }),
  );
  const combined = await cachedCharts(url);
  expect(combined.countries[market.code].tracks).toHaveLength(25);
  expect(combined.countries[CODE_US].valid).toBe(true);
  expect(cacheWrite).not.toHaveBeenCalled();
  const recovered = {
    code: market.code,
    lastUpdated: initial.lastUpdated,
    tracks: [
      {
        ...tracks[0],
        rank: 26,
        appleUrl: tracks[0].appleUrl.replace('/' + CODE_US + '/', '/' + market.code + '/'),
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string) =>
      Response.json(
        address === url ? CHARTS : address.endsWith('initial.json') ? initial : recovered,
      ),
    ),
  );
  expect((await songSource(url, market.code))?.spread).toHaveLength(1);
  expect(cacheWrite).toHaveBeenCalledOnce();
});

test('a recovered file restores cross-country counts only after the original cutoff is verified', async () => {
  const [market] = EXPANSION_COUNTRIES;
  const country = CHARTS.countries[CODE_US];
  const first = country.tracks[0];
  const row = (rank: number, id: number) => ({
    ...first,
    rank,
    spread: 1,
    appleUrl: `https://music.apple.com/${market.code}/album/a/1?i=${id}`,
  });
  const chart = {
    lastUpdated: CHARTS.lastUpdated,
    countries: {
      [market.code]: {
        ...country,
        tracks: Array.from({ length: 25 }, (_, i) => row(i + 1, i + 1)),
      },
      [CODE_US]: {
        ...country,
        tracks: [
          { ...first, appleUrl: `https://music.apple.com/${CODE_US}/album/a/1?i=99`, spread: 1 },
        ],
      },
    },
  };
  const publishedAt = Date.parse(chart.lastUpdated) - 1000;
  const versions = {
    [market.code]: { recover: null, publishedAt },
    [CODE_US]: '00000000-0000-4000-8000-000000000001',
  };
  const url = 'https://data.example.com/charts/v1/charts.json';
  const tail = { code: market.code, lastUpdated: chart.lastUpdated, tracks: [row(26, 99)] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string) => {
      if (address === url) return Response.json(chart);
      if (address.includes('songs/releases/')) return Response.json(versions);
      if (address.endsWith('songs/' + market.code + '.json')) return Response.json(tail);
      return new Response(null, { status: 404 });
    }),
  );
  vi.stubEnv('CHARTS_BLOB_URL', url);
  const incomplete = await serveCharts();
  expect(
    ChartFileSchema.parse(await incomplete.json()).countries[CODE_US].tracks[0].spread,
  ).toBeUndefined();
  expect(connection).toHaveBeenCalledOnce();
  expect((await songSource(url, market.code))?.spread).toBeNull();
  expect(cacheWrite).not.toHaveBeenCalled();
  tail.lastUpdated = new Date(publishedAt).toISOString();
  vi.mocked(connection).mockClear();
  const recovered = await serveCharts();
  expect(ChartFileSchema.parse(await recovered.json()).countries[CODE_US].tracks[0].spread).toBe(2);
  expect(connection).not.toHaveBeenCalled();
  expect(await songSource(url, market.code)).toMatchObject({ publishedAt, spread: [2] });
});
