import { expect, test } from 'vitest';

import { packChart, unpackChart } from '../../src/lib/packed-chart';
import { DATA_CACHE_ENTRY_OVERHEAD, dataCacheEntrySize } from './data-cache-entry';

test('the measured cache value round-trips multibyte chart data', () => {
  const body = JSON.stringify({ name: 'é'.repeat(1000) });
  const value = packChart(body);
  expect(unpackChart(value)).toBe(body);
  expect(dataCacheEntrySize(body)).toBe(value.length + DATA_CACHE_ENTRY_OVERHEAD);
});
