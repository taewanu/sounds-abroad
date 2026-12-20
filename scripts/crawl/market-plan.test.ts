import { beforeEach, expect, test, vi } from 'vitest';

import { CHARTS, CODE_US } from '../../src/lib/__fixtures__';
import { emptyCountry, type ChartFile } from '../../src/lib/chart-schema';
import { BASE_COUNTRIES, COUNTRIES } from '../../src/lib/countries';
import { EXPANSION_COUNTRIES } from '../../src/lib/expansion-countries';
import { getJson, getJsonSnapshot, putJson } from '../lib/object-store';
import { loadCrawlPlan, retainedCodesAt } from './market-plan';

vi.mock('../lib/object-store', () => ({
  getJson: vi.fn(),
  getJsonSnapshot: vi.fn(),
  putJson: vi.fn(),
}));
beforeEach(() => vi.resetAllMocks());

function snapshot(entries = COUNTRIES): ChartFile {
  return {
    lastUpdated: '2026-06-02T11:17:00Z',
    countries: Object.fromEntries(
      entries.map((c) => [c.code, { ...CHARTS.countries[CODE_US], name: c.name }]),
    ),
  };
}

test('a refresh publishes the whole catalogue and keeps staged rows on the first run', async () => {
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

test('each daily chart refreshes once across the four Worker runs', () => {
  const slots = [4, 11, 16, 22].map((hour) =>
    retainedCodesAt(new Date(Date.UTC(2026, 0, 1, hour, 17))),
  );
  const batches = slots.map((kept) => EXPANSION_COUNTRIES.filter((c) => !kept.has(c.code)));
  expect(batches.map((batch) => batch.length)).toEqual([26, 25, 25, 25]);
  expect(batches.flat()).toHaveLength(EXPANSION_COUNTRIES.length);
  expect(new Set(batches.flat())).toEqual(new Set(EXPANSION_COUNTRIES));
  for (const kept of slots) expect(BASE_COUNTRIES.some((c) => kept.has(c.code))).toBe(false);
  expect(retainedCodesAt(new Date('2026-01-02T00:16:00Z'))).toEqual(slots.at(-1));
  expect(retainedCodesAt(new Date('2026-01-02T00:17:00Z'))).toEqual(slots[0]);
  expect(retainedCodesAt(new Date('2026-01-02T04:16:00Z'))).toEqual(slots[0]);
  expect(retainedCodesAt(new Date('2026-01-02T10:30:00Z'))).toEqual(slots[1]);
  expect(retainedCodesAt(new Date('2026-01-02T04:17:00Z'))).toEqual(slots[0]);
});

test('only matching, published tails can replace a feed request', async () => {
  const live = snapshot();
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'live' });
  const plan = await loadCrawlPlan(new Date('2026-01-01T04:17:00Z'));
  const [due, retained] = EXPANSION_COUNTRIES;
  const code = retained.code;
  const file = { code, lastUpdated: live.lastUpdated, tracks: [] };
  expect(await plan.readRetainedTail(due.code)).toBeNull();
  expect(getJson).not.toHaveBeenCalled();
  vi.mocked(getJson).mockRejectedValueOnce(new Error('offline'));
  expect(await plan.readRetainedTail(code)).toBeNull();
  for (const bad of [
    null,
    {},
    { ...file, code: due.code },
    { ...file, lastUpdated: '2026-06-02T12:00:00Z' },
    { ...file, tracks: live.countries[code].tracks },
  ]) {
    vi.mocked(getJson).mockResolvedValueOnce(bad);
    expect(await plan.readRetainedTail(code)).toBeNull();
  }
  vi.mocked(getJson).mockResolvedValueOnce(file);
  expect(await plan.readRetainedTail(code)).toEqual(file);
  expect(getJson).toHaveBeenCalledWith(`charts/v1/songs/${code}.json`);
});

test('staging can recover a failed first refresh without blocking publication when unreadable', async () => {
  const [market] = EXPANSION_COUNTRIES;
  const live = snapshot();
  live.countries[market.code] = emptyCountry(market.name);
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'live' });
  vi.mocked(getJson)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce(snapshot([market]));
  expect(await (await loadCrawlPlan()).fetchPrevious()).toEqual(live);
  expect(await (await loadCrawlPlan()).fetchPrevious()).toEqual(live);
  expect(await (await loadCrawlPlan()).fetchPrevious()).toEqual(snapshot());
});

test('a chart recovered from an invalid live entry always requests a fresh feed', async () => {
  const market = EXPANSION_COUNTRIES[1];
  const live = snapshot();
  live.countries[market.code] = emptyCountry(market.name);
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'live' });
  vi.mocked(getJson)
    .mockResolvedValueOnce(snapshot([market]))
    .mockResolvedValueOnce({
      code: market.code,
      lastUpdated: live.lastUpdated,
      tracks: [],
    });
  const plan = await loadCrawlPlan(new Date('2026-01-01T04:17:00Z'));
  expect((await plan.fetchPrevious())?.countries[market.code].valid).toBe(true);
  expect(await plan.readRetainedTail(market.code)).toBeNull();
});

test('only tails published with the initial catalogue can supply missing live markets', async () => {
  const market = EXPANSION_COUNTRIES[1];
  const live = snapshot(BASE_COUNTRIES);
  const staged = snapshot([market]);
  staged.lastUpdated = '2026-06-02T13:00:00Z';
  const file = { code: market.code, lastUpdated: staged.lastUpdated, tracks: [] };
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'live' });
  vi.mocked(getJson)
    .mockResolvedValueOnce(staged)
    .mockResolvedValueOnce(file)
    .mockResolvedValueOnce({ ...file, lastUpdated: '2026-06-02T13:00:01Z' });
  const plan = await loadCrawlPlan(new Date('2026-01-01T04:17:00Z'));
  expect(await plan.readRetainedTail(market.code)).toEqual(file);
  expect(await plan.readRetainedTail(market.code)).toBeNull();
});
