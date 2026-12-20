import { completeCatalog, INITIAL_CHARTS } from '../../src/lib/chart-catalog';
import {
  ChartFileSchema,
  EAGER_TRACK_COUNT,
  SongsTailFileSchema,
  type ChartFile,
} from '../../src/lib/chart-schema';
import { COUNTRIES } from '../../src/lib/countries';
import { EXPANSION_COUNTRIES } from '../../src/lib/expansion-countries';
import { getJson, getJsonSnapshot } from '../lib/object-store';
import { BLOB_PATHNAME, songsTailPath, uploadCharts } from './upload-blob';

const CRAWL_HOURS_UTC = [4, 11, 16, 22];

export function retainedCodesAt(now: Date): Set<string> {
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const next = CRAWL_HOURS_UTC.findIndex((hour) => hour * 60 + 17 > minute);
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
  const previous =
    live && (await completeCatalog(live, () => getJson('charts/v1/' + INITIAL_CHARTS)));
  return {
    countries: COUNTRIES,
    async readRetainedTail(code: string) {
      if (!retained.has(code)) return null;
      const stored = await getJson(songsTailPath(code)).catch(() => null);
      const result = SongsTailFileSchema.safeParse(stored);
      if (!result.success || result.data.code !== code) return null;
      const tail = result.data;
      if (
        live?.countries[code]?.valid &&
        live.countries[code].tracks.length > 0 &&
        Date.parse(tail.lastUpdated) > Date.parse(live.lastUpdated)
      ) {
        return null;
      }
      if (
        tail.tracks.some(
          (track, i) =>
            track.rank !== EAGER_TRACK_COUNT + 1 + i ||
            new URL(track.appleUrl).pathname.split('/')[1] !== code,
        )
      ) {
        return null;
      }
      return tail;
    },
    fetchPrevious: () => Promise.resolve(previous),
    uploadCharts: (chart: ChartFile) => uploadCharts(chart, etag),
  };
}
