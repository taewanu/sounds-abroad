import { z } from 'zod';

import type { ChartFile } from './chart-schema';
import { EXPANSION_COUNTRIES } from './expansion-countries';

export const SongReleases = z.record(z.string().regex(/^[a-z]{2}$/), z.uuid().nullable());

export function releasePath(chart: ChartFile): string | null {
  if (!EXPANSION_COUNTRIES.some(({ code }) => Object.hasOwn(chart.countries, code))) return null;
  return `songs/releases/${Date.parse(chart.lastUpdated)}.json`;
}

export function songsFolder(version?: string): string {
  return version ? `songs/${version}` : 'songs';
}
