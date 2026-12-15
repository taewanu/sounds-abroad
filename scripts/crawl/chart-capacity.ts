import { ChartFileSchema } from '../../src/lib/chart-schema';
import {
  DATA_CACHE_ENTRY_CAP,
  DATA_CACHE_TARGET_SIZE,
  dataCacheEntrySizeFromBytes,
} from './data-cache-entry';

function estimateEntry(bodyBytes: number, markets: number) {
  const cacheEntrySize = dataCacheEntrySizeFromBytes(bodyBytes);
  return {
    markets,
    bodyBytes,
    cacheEntrySize,
    fitsHeadroomTarget: cacheEntrySize <= DATA_CACHE_TARGET_SIZE,
    fitsCacheLimit: cacheEntrySize <= DATA_CACHE_ENTRY_CAP,
  };
}

export function compareChartCapacity(chartJson: string, targetMarkets: number) {
  if (!Number.isSafeInteger(targetMarkets) || targetMarkets < 1) {
    throw new Error('Target markets must be a positive integer.');
  }

  const raw: unknown = JSON.parse(chartJson);
  const chart = ChartFileSchema.parse(raw);
  const currentMarkets = Object.keys(chart.countries).length;
  const currentBodyBytes = Buffer.byteLength(JSON.stringify(raw));
  const projectedBodyBytes = Math.ceil((currentBodyBytes * targetMarkets) / currentMarkets);

  return {
    cacheEntryLimit: DATA_CACHE_ENTRY_CAP,
    cacheEntryHeadroomTarget: DATA_CACHE_TARGET_SIZE,
    current: estimateEntry(currentBodyBytes, currentMarkets),
    linearProjection: estimateEntry(projectedBodyBytes, targetMarkets),
  };
}
