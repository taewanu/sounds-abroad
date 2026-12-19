import { getJsonSnapshot } from '../lib/object-store';

/** Keep each validated document paired with the version that its write may replace. */
export async function readForUpdate<T>(
  read: (get: (key: string) => Promise<unknown>) => Promise<T>,
) {
  let etag: string | null | undefined;
  const value = await read(async (key) => {
    const snapshot = await getJsonSnapshot(key);
    etag = snapshot.etag;
    return snapshot.value;
  });
  if (etag === undefined) throw new Error('Missing store version.');
  return { value, etag };
}
