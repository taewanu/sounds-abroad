import { ChartFileSchema } from '../../src/lib/chart-schema';
import {
  DATA_CACHE_ENTRY_CAP,
  DATA_CACHE_TARGET_SIZE,
  dataCacheEntrySizeFromBytes,
} from './data-cache-entry';

function estimateEntry(bodyBytes: number, countryEntries: number) {
  const cacheEntrySize = dataCacheEntrySizeFromBytes(bodyBytes);
  return {
    countryEntries,
    bodyBytes,
    cacheEntrySize,
    fitsHeadroomTarget: cacheEntrySize <= DATA_CACHE_TARGET_SIZE,
    fitsCacheLimit: cacheEntrySize <= DATA_CACHE_ENTRY_CAP,
  };
}

export function compareChartCapacity(chartJson: string, targetCountryEntries: number) {
  if (!Number.isSafeInteger(targetCountryEntries) || targetCountryEntries < 1) {
    throw new Error('Target country entries must be a positive integer.');
  }

  const raw: unknown = JSON.parse(chartJson);
  const chart = ChartFileSchema.parse(raw);
  const currentCountryEntries = Object.keys(chart.countries).length;
  const currentBodyBytes = Buffer.byteLength(JSON.stringify(raw));
  const projectedBodyBytes = Math.ceil(
    (currentBodyBytes * targetCountryEntries) / currentCountryEntries,
  );

  return {
    cacheEntryLimit: DATA_CACHE_ENTRY_CAP,
    cacheEntryHeadroomTarget: DATA_CACHE_TARGET_SIZE,
    current: estimateEntry(currentBodyBytes, currentCountryEntries),
    linearProjection: estimateEntry(projectedBodyBytes, targetCountryEntries),
  };
}
