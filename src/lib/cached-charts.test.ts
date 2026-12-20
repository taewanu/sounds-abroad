import { afterEach, expect, test, vi } from 'vitest';

import { revalidate } from '../app/api/charts/route';
import { CHARTS, CODE_US } from './__fixtures__';
import { MUSIC_CHARTS_TAG } from './cache-tags';
import { cachedCharts } from './cached-charts';
import { COUNTRIES } from './countries';
import { EXPANSION_COUNTRIES } from './expansion-countries';

const cacheOptions = vi.hoisted(() => ({}));
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (url: string) => Promise<string>, _keys: string[], options: object) => {
    Object.assign(cacheOptions, options);
    return fn;
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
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
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(live))
    .mockResolvedValueOnce(Response.json(initial));
  vi.stubGlobal('fetch', request);
  const url = 'https://data.example.com/charts/v1/charts.json';
  const first = await cachedCharts(url);
  expect(first.countries[existing.code].name).toBe('Current');
  expect(Object.keys(first.countries)).toHaveLength(COUNTRIES.length);
  expect(request).toHaveBeenNthCalledWith(
    2,
    'https://data.example.com/charts/v1/catalog/initial.json',
    expect.objectContaining({ cache: 'no-store' }),
  );
  request.mockResolvedValueOnce(Response.json(first));
  expect(await cachedCharts(url)).toEqual(first);
  expect(request).toHaveBeenCalledTimes(3);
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
test('a missing live chart cannot be replaced with staged rows', async () => {
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', request);
  await expect(
    cachedCharts('https://data.example.com/charts/v1/charts.json'),
  ).rejects.toMatchObject({ status: 404 });
  expect(request).toHaveBeenCalledOnce();
});
