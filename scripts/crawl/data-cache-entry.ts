import { COUNTRIES } from '../../src/lib/countries';
import { packChart } from '../../src/lib/packed-chart';

export const DATA_CACHE_ENTRY_CAP = 2 * 1024 * 1024;
export const DATA_CACHE_ENTRY_OVERHEAD =
  1024 +
  JSON.stringify(
    Object.fromEntries(
      COUNTRIES.map(({ code }) => [
        code,
        { fromLiveChart: false, publishedAt: Number.MAX_SAFE_INTEGER, version: '0'.repeat(36) },
      ]),
    ),
  ).length;
export const DATA_CACHE_HEADROOM = Math.ceil(DATA_CACHE_ENTRY_CAP * 0.02);
export const DATA_CACHE_TARGET_SIZE = DATA_CACHE_ENTRY_CAP - DATA_CACHE_HEADROOM;

export function dataCacheEntrySize(body: string): number {
  return packChart(body).length + DATA_CACHE_ENTRY_OVERHEAD;
}
