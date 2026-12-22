import { expect, test } from 'vitest';

import { COUNTRIES } from '../../src/lib/countries';
import { packChart, unpackChart } from '../../src/lib/packed-chart';
import { DATA_CACHE_ENTRY_OVERHEAD, dataCacheEntrySize } from './data-cache-entry';

test('the measured cache value round-trips multibyte chart data', () => {
  const body = JSON.stringify({ name: 'é'.repeat(1000) });
  const value = packChart(body);
  expect(unpackChart(value)).toBe(body);
  expect(dataCacheEntrySize(body)).toBe(value.length + DATA_CACHE_ENTRY_OVERHEAD);
});

test('a full publication fits the reserved space for ranking sources', () => {
  const sources = Object.fromEntries(
    COUNTRIES.map(({ code }) => [
      code,
      {
        fromLiveChart: true,
        version: '00000000-0000-4000-8000-000000000001',
        publishedAt: Date.parse('2026-05-16T00:00:00.000Z'),
      },
    ]),
  );
  expect(JSON.stringify(sources).length).toBeLessThanOrEqual(DATA_CACHE_ENTRY_OVERHEAD);
});
