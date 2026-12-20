import { z } from 'zod';

import { EAGER_TRACK_COUNT, type ChartFile, type SongsTailFile } from './chart-schema';
import { EXPANSION_COUNTRIES } from './expansion-countries';

const SongRelease = z.union([
  z.uuid(),
  z.object({ recover: z.uuid().nullable(), publishedAt: z.number().int() }),
]);
export const SongReleases = z.record(z.string().regex(/^[a-z]{2}$/), SongRelease);
export type SongVersions = z.infer<typeof SongReleases>;

export function releasesFor(chart: ChartFile) {
  return SongReleases.superRefine((versions, ctx) => {
    for (const [code, country] of Object.entries(chart.countries)) {
      if (country.valid && country.tracks.length && !versions[code]) {
        ctx.addIssue({ code: 'custom', path: [code], message: 'Missing song version for ' + code });
      }
    }
  });
}

export function songSnapshot(version: SongVersions[string] | undefined, publishedAt: number) {
  return typeof version === 'object'
    ? { version: version.recover ?? undefined, publishedAt: version.publishedAt }
    : { version, publishedAt };
}

export function matchesPublication(tail: SongsTailFile, code: string, publishedAt: number) {
  return (
    tail.code === code &&
    Date.parse(tail.lastUpdated) <= publishedAt &&
    tail.tracks.every(
      (track, i) =>
        track.rank === EAGER_TRACK_COUNT + 1 + i &&
        new URL(track.appleUrl).pathname.split('/')[1] === code,
    )
  );
}

export function releasePath(chart: ChartFile): string | null {
  if (!EXPANSION_COUNTRIES.some(({ code }) => Object.hasOwn(chart.countries, code))) return null;
  return `songs/releases/${Date.parse(chart.lastUpdated)}.json`;
}

export function songsFolder(version?: string): string {
  return version ? `songs/${version}` : 'songs';
}
