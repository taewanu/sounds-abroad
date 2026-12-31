import { assertObjectStoreEnv } from '../lib/object-store';

export function assertPublisherConfiguration() {
  if (!process.env.CHARTS_BLOB_URL) throw new Error('CHARTS_BLOB_URL is not configured.');
  assertObjectStoreEnv('Configure the local publisher.');
}
