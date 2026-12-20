import { ChartFileSchema } from '../../src/lib/chart-schema';
import {
  DATA_CACHE_ENTRY_CAP,
  DATA_CACHE_TARGET_SIZE,
  dataCacheEntrySize,
  DATA_CACHE_ENTRY_OVERHEAD,
} from './data-cache-entry';

function estimateEntry(bodyBytes: number, countryEntries: number, cacheEntrySize: number) {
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
  const body = JSON.stringify(raw);
  const currentBodyBytes = Buffer.byteLength(body);
  const currentSize = dataCacheEntrySize(body);
  const projectedSize =
    DATA_CACHE_ENTRY_OVERHEAD +
    Math.ceil(
      ((currentSize - DATA_CACHE_ENTRY_OVERHEAD) * targetCountryEntries) / currentCountryEntries,
    );
  const projectedBodyBytes = Math.ceil(
    (currentBodyBytes * targetCountryEntries) / currentCountryEntries,
  );

  return {
    cacheEntryLimit: DATA_CACHE_ENTRY_CAP,
    cacheEntryHeadroomTarget: DATA_CACHE_TARGET_SIZE,
    current: estimateEntry(currentBodyBytes, currentCountryEntries, currentSize),
    linearProjection: estimateEntry(projectedBodyBytes, targetCountryEntries, projectedSize),
  };
}
