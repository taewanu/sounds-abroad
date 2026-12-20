import { expect, test } from 'vitest';

import { emptyCountry, type ChartFile } from '../../src/lib/chart-schema';
import { BASE_COUNTRIES, COUNTRIES } from '../../src/lib/countries';
import { EXPANSION_COUNTRIES } from '../../src/lib/expansion-countries';
import { DATA_CACHE_TARGET_SIZE } from './data-cache-entry';
import { planMarkets } from './market-plan';

const now = new Date('2026-06-02T11:17:00Z');
const earlier = '2026-06-02T04:59:00Z';

function snapshot(countries = BASE_COUNTRIES, lastUpdated = earlier): ChartFile {
  return {
    lastUpdated,
    countries: Object.fromEntries(countries.map((c) => [c.code, emptyCountry(c.name)])),
  };
}

test('the first rollout is bounded and later runs on its local date retain every addition', () => {
  const first = planMarkets(snapshot(BASE_COUNTRIES, now.toISOString()), now);
  expect(first.countries).toEqual(BASE_COUNTRIES);
  expect(first.additions).toEqual(EXPANSION_COUNTRIES.slice(0, 5));
  const live = [...first.countries, ...first.additions];
  const sameDay = planMarkets(snapshot(live, now.toISOString()), new Date('2026-06-03T04:17:00Z'));
  expect(sameDay).toEqual({ countries: live, additions: [] });
});

test('the first run across Vancouver midnight adds one unpublished market even after missed days', () => {
  const live = [...BASE_COUNTRIES, EXPANSION_COUNTRIES[0]];
  const previous = snapshot(live);
  const next = planMarkets(previous, now);
  expect(next.countries).toEqual(live);
  expect(next.additions).toHaveLength(1);
  expect(previous.countries).not.toHaveProperty(next.additions[0].code);
  const later = planMarkets(previous, new Date('2026-06-05T11:17:00Z'));
  expect(later.additions).toHaveLength(1);
  expect(later.additions).not.toEqual(next.additions);
});

test('a full catalogue or a tight cache budget leaves existing markets in place', () => {
  expect(planMarkets(snapshot(COUNTRIES), now)).toEqual({ countries: COUNTRIES, additions: [] });
  const previous = snapshot();
  previous.countries[BASE_COUNTRIES[0].code].name = 'x'.repeat(DATA_CACHE_TARGET_SIZE);
  expect(planMarkets(previous, now)).toEqual({ countries: BASE_COUNTRIES, additions: [] });
});

test('an outdated catalogue cannot drop a published market', () => {
  const previous = snapshot();
  previous.countries.zz = emptyCountry('Unrecognized');
  expect(() => planMarkets(previous, now)).toThrow('outside this checkout');
});

test('a missing chart starts a rollout while a completed empty rollout rotates past failed candidates', () => {
  const first = planMarkets(null, now);
  expect(first.countries).toEqual(BASE_COUNTRIES);
  expect(first.additions).toHaveLength(5);
  const previous = snapshot(BASE_COUNTRIES, now.toISOString());
  expect(planMarkets(previous, now, '2026-06-02').additions).toEqual([]);
  expect(
    planMarkets(previous, new Date('2026-06-03T11:17:00Z'), '2026-06-02').additions,
  ).toHaveLength(1);
});

test('a retry across UTC midnight keeps the same local-day candidate', () => {
  const previous = snapshot([...BASE_COUNTRIES, EXPANSION_COUNTRIES[0]]);
  const before = planMarkets(previous, new Date('2026-06-02T23:59:00Z'));
  const after = planMarkets(previous, new Date('2026-06-03T00:01:00Z'));
  expect(before.additions).toHaveLength(1);
  expect(after.additions).toEqual(before.additions);
});

test('a late publication still allows a new attempt on the next local date', () => {
  const chart = snapshot([...BASE_COUNTRIES, EXPANSION_COUNTRIES[0]], '2026-06-02T07:01:00Z');
  expect(planMarkets(chart, now, '2026-06-01').additions).toHaveLength(1);
  expect(planMarkets(chart, now, '2026-06-02').additions).toHaveLength(0);
});
