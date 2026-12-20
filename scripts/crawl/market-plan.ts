import { randomUUID } from 'node:crypto';

import { completeCatalog, INITIAL_CHARTS } from '../../src/lib/chart-catalog';
import {
  ChartFileSchema,
  EAGER_TRACK_COUNT,
  SongsTailFileSchema,
  type ChartFile,
  type SongsTailFile,
} from '../../src/lib/chart-schema';
import { COUNTRIES } from '../../src/lib/countries';
import { EXPANSION_COUNTRIES } from '../../src/lib/expansion-countries';
import {
  matchesPublication,
  releasePath,
  songSnapshot,
  SongReleases,
  type SongVersions,
} from '../../src/lib/song-releases';
import { DUPLICATE_WINDOW_HOURS } from '../../workers/crawl-trigger/dispatch';
import { getJson, getJsonSnapshot, putJson } from '../lib/object-store';
import { BLOB_PATHNAME, songsTailPath, uploadCharts, uploadSongsTail } from './upload-blob';

const CRAWL_HOURS_UTC = [4, 11, 16, 22];

export function retainedCodesAt(now: Date): Set<string> {
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const windowEnd = minute + DUPLICATE_WINDOW_HOURS * 60;
  const next = CRAWL_HOURS_UTC.findIndex((hour) => hour * 60 + 17 > windowEnd);
  const slot = next > 0 ? next - 1 : CRAWL_HOURS_UTC.length - 1;
  return new Set(
    EXPANSION_COUNTRIES.filter((_, index) => index % CRAWL_HOURS_UTC.length !== slot).map(
      ({ code }) => code,
    ),
  );
}

export async function loadCrawlPlan(now = new Date()) {
  const retained = retainedCodesAt(now);
  const { value, etag } = await getJsonSnapshot(BLOB_PATHNAME);
  const live = etag === null ? null : ChartFileSchema.parse(value);
  const known = new Set(COUNTRIES.map(({ code }) => code));
  if (live && Object.keys(live.countries).some((code) => !known.has(code))) {
    throw new Error(
      'Published chart contains a country outside this checkout. Update before publishing.',
    );
  }
  const catalog =
    live &&
    (await completeCatalog(live, async () =>
      ChartFileSchema.nullable().parse(await getJson('charts/v1/' + INITIAL_CHARTS)),
    ));
  const path = live && releasePath(live);
  const published = path ? SongReleases.parse(await getJson('charts/v1/' + path)) : {};
  const generation = randomUUID();
  const versions: SongVersions = {};

  async function readPreviousTail(code: string) {
    const time = catalog?.publishedAt[code];
    if (time === undefined || (path && live?.countries[code]?.valid && !published[code]))
      return null;
    const { version, publishedAt } = songSnapshot(published[code], time);
    const stored = await getJson(songsTailPath(code, version)).catch(() => null);
    const result = SongsTailFileSchema.safeParse(stored);
    if (!result.success || !matchesPublication(result.data, code, publishedAt)) return null;
    const tail = result.data;
    if (tail.tracks.length && catalog?.chart.countries[code].tracks.length !== EAGER_TRACK_COUNT)
      return null;
    return tail;
  }

  return {
    countries: COUNTRIES,
    readPreviousTail,
    async readRetainedTail(code: string) {
      if (!live || !retained.has(code)) return null;
      const current = live.countries[code];
      if (current && (!current.valid || !current.tracks.length)) return null;
      return readPreviousTail(code);
    },
    fetchPrevious: () => Promise.resolve(catalog?.chart ?? null),
    async uploadSongsTail(file: SongsTailFile, unchanged = false) {
      const prior = published[file.code];
      if (unchanged && typeof prior === 'string') {
        versions[file.code] = prior;
        return;
      }
      await uploadSongsTail(file, generation);
      versions[file.code] = generation;
    },
    async uploadCharts(chart: ChartFile, unavailable: readonly string[] = []) {
      for (const code of unavailable) {
        const time = catalog?.publishedAt[code];
        if (time === undefined) throw new Error('No published chart to recover for ' + code);
        const snapshot = songSnapshot(published[code], time);
        versions[code] = { recover: snapshot.version ?? null, publishedAt: snapshot.publishedAt };
      }
      const nextPath = releasePath(chart);
      if (!nextPath) throw new Error('Cannot publish an incomplete catalogue.');
      for (const [code, country] of Object.entries(chart.countries)) {
        if (country.valid && country.tracks.length && !Object.hasOwn(versions, code)) {
          throw new Error('Missing song file for ' + code);
        }
      }
      await putJson('charts/v1/' + nextPath, JSON.stringify(versions), null);
      return uploadCharts(chart, etag);
    },
  };
}
