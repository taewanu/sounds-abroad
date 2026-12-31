import { assertObjectStoreEnv } from '../lib/object-store';

function assertChartUrl(name: string, value: string) {
  const url = URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error(`${name} must be an absolute HTTP(S) URL without embedded credentials.`);
  }
  if (url.protocol === 'http:' && process.env.CHARTS_READ_KEY) {
    throw new Error(`${name} must use HTTPS when CHARTS_READ_KEY is configured.`);
  }
}

export function assertPublisherConfiguration() {
  const current = process.env.CHARTS_BLOB_URL;
  if (!current) throw new Error('CHARTS_BLOB_URL is not configured.');
  assertChartUrl('CHARTS_BLOB_URL', current);
  const previous = process.env.CHARTS_PREV_BLOB_URL;
  if (previous) assertChartUrl('CHARTS_PREV_BLOB_URL', previous);
  assertObjectStoreEnv('Configure the local publisher.');
}
