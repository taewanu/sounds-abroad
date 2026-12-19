import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import type { Commentary } from '../../src/lib/chart-schema';
import type { CommentaryStore } from '../../src/lib/commentary-store';
import { getJson, putJson } from '../lib/object-store';
import { AnsweredBySchema, type AnsweredBy } from './drops';

export const PUBLISHES_PATHNAME = 'commentary/v1/publishes.json';

const PublishRecordSchema = AnsweredBySchema.extend({
  publishedAt: z.string(),
});

export const PublishesStoreSchema = z.record(z.string(), PublishRecordSchema);

export type PublishesStore = z.infer<typeof PublishesStoreSchema>;

// A failed card upload must never change the model record of a live card (ADR-0026).
export function preparePublication(
  prior: PublishesStore,
  published: CommentaryStore,
  answeredBy: Readonly<Record<string, AnsweredBy>>,
  publishedAt: string,
) {
  const ledger = { ...prior };
  const cards: Record<string, Commentary & { publishId: string }> = {};
  const publishId = randomUUID();
  for (const [key, card] of Object.entries(published)) {
    cards[key] = { ...card, publishId };
    ledger[`${publishId}:${key}`] = { ...answeredBy[key], publishedAt };
  }
  return { cards, ledger };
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
