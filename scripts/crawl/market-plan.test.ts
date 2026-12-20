import { beforeEach, expect, test, vi } from 'vitest';

import { emptyCountry, type ChartFile } from '../../src/lib/chart-schema';
import { BASE_COUNTRIES, COUNTRIES } from '../../src/lib/countries';
import { EXPANSION_COUNTRIES } from '../../src/lib/expansion-countries';
import { getJson, getJsonSnapshot, putJson } from '../lib/object-store';
import { loadCrawlPlan } from './market-plan';

vi.mock('../lib/object-store', () => ({
  getJson: vi.fn(),
  getJsonSnapshot: vi.fn(),
  putJson: vi.fn(),
}));
beforeEach(() => vi.resetAllMocks());

function snapshot(entries = COUNTRIES): ChartFile {
  return {
    lastUpdated: '2026-06-02T11:17:00Z',
    countries: Object.fromEntries(entries.map((c) => [c.code, emptyCountry(c.name)])),
  };
}

test('a refresh targets the whole catalogue and keeps staged rows on the first run', async () => {
  const live = snapshot(BASE_COUNTRIES);
  const staged = snapshot(EXPANSION_COUNTRIES);
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'current' });
  vi.mocked(getJson).mockResolvedValue(staged);
  const plan = await loadCrawlPlan();
  expect(plan.countries).toEqual(COUNTRIES);
  expect(await plan.fetchPrevious()).toEqual(snapshot());
  expect(getJson).toHaveBeenCalledWith('charts/v1/catalog/initial.json');
  await plan.uploadCharts(snapshot());
  expect(putJson).toHaveBeenCalledWith(
    'charts/v1/charts.json',
    JSON.stringify(snapshot()),
    'current',
  );
});

test('a complete live chart needs no staging read', async () => {
  const current = snapshot();
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: current, etag: 'live' });
  const plan = await loadCrawlPlan();
  expect(await plan.fetchPrevious()).toEqual(current);
  expect(getJson).not.toHaveBeenCalled();
});

test('a missing object permits a first publication but an invalid snapshot stops a refresh', async () => {
  vi.mocked(getJsonSnapshot)
    .mockResolvedValueOnce({ value: null, etag: null })
    .mockResolvedValueOnce({ value: null, etag: 'bad' });
  const plan = await loadCrawlPlan();
  expect(plan.countries).toEqual(COUNTRIES);
  expect(await plan.fetchPrevious()).toBeNull();
  await expect(loadCrawlPlan()).rejects.toThrow();
});

test('an old checkout cannot remove published markets', async () => {
  const current = snapshot();
  current.countries.zz = emptyCountry('Unknown');
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: current, etag: 'live' });
  await expect(loadCrawlPlan()).rejects.toThrow('outside this checkout');
});

test('a missing initial snapshot still permits the first full refresh', async () => {
  const current = snapshot(BASE_COUNTRIES);
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: current, etag: 'live' });
  vi.mocked(getJson).mockResolvedValue(null);
  const plan = await loadCrawlPlan();
  expect(plan.countries).toEqual(COUNTRIES);
  expect(await plan.fetchPrevious()).toEqual(current);
});
