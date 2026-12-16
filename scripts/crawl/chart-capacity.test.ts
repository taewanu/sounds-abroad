import { expect, test } from 'vitest';

import { compareChartCapacity } from './chart-capacity';
import {
  DATA_CACHE_ENTRY_CAP,
  DATA_CACHE_ENTRY_OVERHEAD,
  DATA_CACHE_TARGET_SIZE,
  dataCacheEntrySize,
} from './data-cache-entry';

const snapshot = {
  lastUpdated: '2026-12-15T08:00:00Z',
  countries: {
    ci: { name: 'Côte d’Ivoire', valid: true, tracks: [] },
    kr: { name: '대한민국', valid: false, tracks: [] },
  },
};

test('sizes the compact UTF-8 snapshot and counts failed country entries', () => {
  const compact = JSON.stringify(snapshot);
  const report = compareChartCapacity(JSON.stringify(snapshot, null, 2), 2);

  expect(report.current).toEqual({
    countryEntries: 2,
    bodyBytes: Buffer.byteLength(compact),
    cacheEntrySize: dataCacheEntrySize(compact),
    fitsHeadroomTarget: true,
    fitsCacheLimit: true,
  });
  expect(report.linearProjection).toEqual(report.current);
});

test('labels a scaled estimate separately from the measured snapshot', () => {
  const compact = JSON.stringify(snapshot);
  const report = compareChartCapacity(compact, 166);
  const estimatedBodyBytes = Math.ceil((Buffer.byteLength(compact) * 166) / 2);

  expect(report.current.countryEntries).toBe(2);
  expect(report.linearProjection).toEqual({
    countryEntries: 166,
    bodyBytes: estimatedBodyBytes,
    cacheEntrySize: 4 * Math.ceil(estimatedBodyBytes / 3) + DATA_CACHE_ENTRY_OVERHEAD,
    fitsHeadroomTarget: true,
    fitsCacheLimit: true,
  });
});

test('distinguishes the cache headroom target from its hard limit', () => {
  const asSmallestSnapshot = (bodyBytes: number) => {
    const base = {
      ...snapshot,
      countries: { ci: { ...snapshot.countries.ci, name: '' } },
    };
    base.countries.ci.name = 'a'.repeat(bodyBytes - Buffer.byteLength(JSON.stringify(base)));
    return JSON.stringify(base);
  };
  const lastTargetBody = Math.floor((DATA_CACHE_TARGET_SIZE - DATA_CACHE_ENTRY_OVERHEAD) / 4) * 3;
  const lastCacheBody = Math.floor((DATA_CACHE_ENTRY_CAP - DATA_CACHE_ENTRY_OVERHEAD) / 4) * 3;

  const target = compareChartCapacity(asSmallestSnapshot(lastTargetBody), 1);
  const overTarget = compareChartCapacity(asSmallestSnapshot(lastTargetBody + 1), 1);
  const limit = compareChartCapacity(asSmallestSnapshot(lastCacheBody), 1);
  const overLimit = compareChartCapacity(asSmallestSnapshot(lastCacheBody + 1), 1);

  expect(target.current.fitsHeadroomTarget).toBe(true);
  expect(overTarget.current.fitsHeadroomTarget).toBe(false);
  expect(limit.current.fitsCacheLimit).toBe(true);
  expect(overLimit.current.fitsCacheLimit).toBe(false);
});

test('refuses an empty country set or an invalid target', () => {
  const compact = JSON.stringify(snapshot);
  expect(() => compareChartCapacity(JSON.stringify({ ...snapshot, countries: {} }), 166)).toThrow(
    'countries must have at least one entry',
  );
  expect(() => compareChartCapacity(compact, 1.5)).toThrow(
    'Target country entries must be a positive integer.',
  );
});
