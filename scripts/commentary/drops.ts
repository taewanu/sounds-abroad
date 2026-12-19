import { z } from 'zod';

import { COMMENTARY_EXPIRY_MS } from '../../src/lib/commentary-store';
import type { DropRecord } from './route';

export const DEFAULT_MAX_ATTEMPTS = 2;

export const SOURCE_LIMIT_WAIT_MS = 48 * 60 * 60 * 1000;
export const NO_STATED_CAUSE_WAIT_MS = COMMENTARY_EXPIRY_MS;

export const DROPS_PATHNAME = 'commentary/v1/drops.json';

export const AnsweredBySchema = z.object({
  drafter: z.string().optional(),
  judge: z.string().optional(),
});

export type AnsweredBy = z.infer<typeof AnsweredBySchema>;

export const DropAttemptSchema = z.object({
  attempts: z.number().int().nonnegative(),
  reasons: z.array(z.string()),
  lastTriedAt: z.string().optional(),
  lastTriedBy: AnsweredBySchema.optional(),
  sourceLimitedAt: z.iso.datetime().optional(),
  noStatedCauseAt: z.string().optional(),
  noStatedCauseBy: z.string().optional(),
});

export const DropsStoreSchema = z.record(z.string(), DropAttemptSchema);

export type DropAttempt = z.infer<typeof DropAttemptSchema>;
export type DropsStore = z.infer<typeof DropsStoreSchema>;

export interface BatchOutcomes {
  dropped: DropRecord[];
  publishedKeys: readonly string[];
  noStatedCauseKeys: readonly string[];
  sourceDeferral?: { keys: readonly string[]; at: string };
  answeredBy?: Readonly<Record<string, AnsweredBy>>;
}

export function recordOutcomes(
  prior: DropsStore,
  { dropped, publishedKeys, noStatedCauseKeys, sourceDeferral, answeredBy = {} }: BatchOutcomes,
  triedAt: string,
): DropsStore {
  const next: DropsStore = { ...prior };
  for (const key of publishedKeys) {
    delete next[key];
  }
  for (const { key, reasons } of dropped) {
    next[key] = {
      ...prior[key],
      attempts: (prior[key]?.attempts ?? 0) + 1,
      reasons,
      lastTriedAt: triedAt,
      lastTriedBy: answeredBy[key],
    };
  }
  for (const key of noStatedCauseKeys) {
    next[key] = {
      ...(prior[key] ?? { attempts: 0, reasons: [] }),
      noStatedCauseAt: triedAt,
      noStatedCauseBy: answeredBy[key]?.drafter,
    };
  }
  if (sourceDeferral) {
    for (const key of sourceDeferral.keys) {
      next[key] = {
        ...(prior[key] ?? { attempts: 0, reasons: [] }),
        sourceLimitedAt: sourceDeferral.at,
      };
    }
  }
  return next;
}
