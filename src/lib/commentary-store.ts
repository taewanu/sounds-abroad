import { z } from 'zod';

import { CommentarySchema, type ChartFile, type Commentary } from './chart-schema';

export const CommentaryStoreSchema = z.record(z.string(), CommentarySchema);

export type CommentaryStore = z.infer<typeof CommentaryStoreSchema>;

/** Commentary is English-only for now; the key carries the language so other
 * languages slot in later without re-keying the store. */
export const DEFAULT_LANG = 'en';

/**
 * Folds away differences that don't change which track this is: surrounding and
 * repeated whitespace, case, and Unicode composition (so a title keys the same
 * whether its accents arrive composed or decomposed).
 */
export function normalizeForKey(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Identity of a charting track across countries: same artist + title yields the
 * same key, so a blurb is written once and reused everywhere the track charts.
 */
export function commentaryKey(lang: string, artist: string, name: string): string {
  return `${lang}:${normalizeForKey(artist)}|${normalizeForKey(name)}`;
}

/**
 * How long a `why-charting` card stays baked after its `generatedAt`: a claim
 * about a moment goes stale once the moment passes (ADR-0026).
 */
export const COMMENTARY_EXPIRY_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Whether the crawl bakes a card: only a `why-charting` card younger than the
 * expiry length. Any other stored card stays in the store but shows nowhere, and
 * its track queues for a redraft (ADR-0026).
 */
export function isBakeable(card: Commentary, now: Date): boolean {
  return (
    card.claim === 'why-charting' &&
    now.getTime() - Date.parse(card.generatedAt) < COMMENTARY_EXPIRY_MS
  );
}

function publishedTrackKey(artist: string, name: string) {
  return JSON.stringify([normalizeForKey(artist), normalizeForKey(name)]);
}

export function publishedCommentary(charts: ChartFile) {
  const cards = new Map<string, Commentary>();
  const publishedAt = new Date(charts.lastUpdated);
  for (const { valid, tracks, localGem } of Object.values(charts.countries)) {
    if (!valid) continue;
    for (const track of localGem ? [...tracks, localGem] : tracks) {
      const { commentary, artist, name } = track;
      if (!commentary || !isBakeable(commentary, publishedAt)) continue;
      cards.set(publishedTrackKey(artist, name), commentary);
    }
  }
  return {
    publishedAt: String(publishedAt.getTime()),
    get: (artist: string, name: string) => cards.get(publishedTrackKey(artist, name)),
  };
}

export type PublishedCommentary = ReturnType<typeof publishedCommentary>;

/** The stored blurb for a track, or null when none is on file. */
export function commentaryForTrack(
  store: CommentaryStore,
  lang: string,
  artist: string,
  name: string,
): Commentary | null {
  return store[commentaryKey(lang, artist, name)] ?? null;
}
