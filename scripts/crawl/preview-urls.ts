import { batchIds, ItunesLookupError, type LookupTally } from './itunes-lookup';
import type { BatchLookup } from './lookup-retry';

export async function resolvePreviewUrls(
  ids: readonly string[],
  cc: string,
  lookupTracks: BatchLookup,
  logLabel: 'lookup' | 'playlist lookup',
  signal?: AbortSignal,
): Promise<{ previews: Map<string, string>; lookups: LookupTally }> {
  const previews = new Map<string, string>();

  for (const batch of batchIds(ids)) {
    signal?.throwIfAborted();
    try {
      const resolved = await lookupTracks(batch, cc);
      for (const [id, result] of resolved) {
        previews.set(id, result.previewUrl);
      }
    } catch (err) {
      if (!(err instanceof ItunesLookupError)) throw err;
      console.warn(`[crawl ${cc}] ${logLabel} ${err.kind} for ${batch.length} ids: ${err.message}`);
    }
  }

  return {
    previews,
    lookups: { requested: ids.length, resolved: previews.size },
  };
}
