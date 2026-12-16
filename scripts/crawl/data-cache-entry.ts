/**
 * Next.js 16.4.6 refuses to cache a fetch whose entry, measured as
 * `JSON.stringify(entry).length`, exceeds this (`IncrementalCache.set` in
 * `node_modules/next/dist/server/lib/incremental-cache/index.js`).
 */
export const DATA_CACHE_ENTRY_CAP = 2 * 1024 * 1024;

/**
 * Allowance for what the entry holds beside the body: the response's headers,
 * status and URL, which the store decides at read time (887 characters on
 * 2026-11-10).
 */
export const DATA_CACHE_ENTRY_OVERHEAD = 1024;

/**
 * Room the published chart file must leave under the cap: 2%, more than the
 * largest country's share of the entry (35,382 characters on 2026-11-28), so
 * the run that first breaches it still has a country's worth of growth left
 * before reads fall through to the store.
 */
export const DATA_CACHE_HEADROOM = Math.ceil(DATA_CACHE_ENTRY_CAP * 0.02);

/** The largest entry that still leaves `DATA_CACHE_HEADROOM` under the cap. */
export const DATA_CACHE_TARGET_SIZE = DATA_CACHE_ENTRY_CAP - DATA_CACHE_HEADROOM;

/**
 * The size Next.js measures against the cap for a response carrying `body`,
 * which it stores base64-encoded: four characters for every three bytes.
 */
export function dataCacheEntrySize(body: string): number {
  return dataCacheEntrySizeFromBytes(Buffer.byteLength(body));
}

export function dataCacheEntrySizeFromBytes(bodyBytes: number): number {
  return 4 * Math.ceil(bodyBytes / 3) + DATA_CACHE_ENTRY_OVERHEAD;
}
