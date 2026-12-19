import { z } from 'zod';

import { getJson, putJson } from '../lib/object-store';
import { AnsweredBySchema, type AnsweredBy } from './drops';

/**
 * The publish ledger: which models drafted and judged each live card, and when
 * it published. It sits beside the commentary store for the same reason the
 * drop ledger does: the crawl bakes every commentary entry into the served
 * charts (ADR-0007), so a record of how a card was made stays out of
 * commentary.json and out of the published card shape. Read it to see which
 * cards a change in the model behind the `opus` alias touched (ADR-0026).
 *
 * It is written before the store, so every card published since it existed has
 * a record. A record whose key is not in the live store names a card a replace
 * removed, or a publish whose store upload failed, so read it against the store.
 */

export const PUBLISHES_PATHNAME = 'commentary/v1/publishes.json';

const PublishRecordSchema = AnsweredBySchema.extend({
  publishedAt: z.string(),
});

export const PublishesStoreSchema = z.record(z.string(), PublishRecordSchema);

export type PublishesStore = z.infer<typeof PublishesStoreSchema>;

/**
 * Records the keys one run published. A republished key's record is replaced,
 * since the live store holds one card per key. Pure, so it is tested without
 * the store.
 */
export function recordPublishes(
  prior: PublishesStore,
  publishedKeys: readonly string[],
  answeredBy: Readonly<Record<string, AnsweredBy>>,
  publishedAt: string,
): PublishesStore {
  const next: PublishesStore = { ...prior };
  for (const key of publishedKeys) {
    next[key] = { ...answeredBy[key], publishedAt };
  }
  return next;
}

/**
 * Reads the publish ledger. A ledger never written reads as empty; a failed read
 * or a bad payload throws, so a run never rewrites the ledger from an empty base.
 */
export async function readPublishes(
  read: (key: string) => Promise<unknown> = getJson,
): Promise<PublishesStore> {
  const json = await read(PUBLISHES_PATHNAME);
  if (json === null) return {};
  const parsed = PublishesStoreSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`Publish ledger at ${PUBLISHES_PATHNAME} failed schema validation.`);
  }
  return parsed.data;
}

export async function uploadPublishes(
  publishes: PublishesStore,
  etag: string | null,
): Promise<string> {
  return putJson(PUBLISHES_PATHNAME, JSON.stringify(publishes, null, 2), etag);
}
