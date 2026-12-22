import { unstable_cache } from 'next/cache';
import { connection } from 'next/server';

import { MUSIC_CHARTS_TAG } from './cache-tags';
import { completeCatalog, INITIAL_CHARTS } from './chart-catalog';
import {
  ChartPartFetchError,
  ChartPartValidationError,
  fetchSongReleases,
  fetchSongsTail,
} from './chart-parts';
import { EAGER_TRACK_COUNT, type ChartFile } from './chart-schema';
import { bakeGem, bakeSpread } from './chart-spread';
import { fetchCharts } from './charts-client';
import { COUNTRIES } from './countries';
import { packChart, unpackChart } from './packed-chart';
import { matchesPublication, releasePath, songSnapshot, type SongVersions } from './song-releases';
import { sameTrack } from './track-identity';

interface SongSource {
  fromLiveChart: boolean;
  publishedAt: number;
  version?: string;
  spread?: number[] | null;
}

interface CatalogueEntry {
  packed: string;
  sources: Record<string, SongSource>;
}

// A rejected cache fill keeps the next read eligible to recover missing ranks.
class IncompleteCatalogue extends Error {
  constructor(
    readonly entry: CatalogueEntry,
    readonly sourceError?: Error,
  ) {
    super('Song ranks unavailable');
  }
}

export class UnpublishedTail extends Error {}

export const cachedSongsTail = unstable_cache(
  async (url: string, code: string, version: string | undefined, publishedAt: number) => {
    const file = await fetchSongsTail(url, code, version);
    if (!matchesPublication(file, code, publishedAt))
      throw new UnpublishedTail('Unpublished ranks for ' + code);
    return file;
  },
  ['published-song-tail'],
  { tags: [MUSIC_CHARTS_TAG] },
);

const TAIL_BATCH_SIZE = 12;

async function combineRankings(
  url: string,
  chart: ChartFile,
  sources: Record<string, SongSource>,
  recovering: string[],
) {
  const entries = Object.entries(sources).sort(
    ([a], [b]) => Number(recovering.includes(b)) - Number(recovering.includes(a)),
  );
  const missing = new Set<string>();
  const countries = structuredClone(chart.countries);
  for (let i = 0; i < entries.length; i += TAIL_BATCH_SIZE) {
    if (missing.size) break;
    await Promise.all(
      entries.slice(i, i + TAIL_BATCH_SIZE).map(async ([code, source]) => {
        const country = countries[code];
        if (country.tracks.length < EAGER_TRACK_COUNT) return;
        const file = await cachedSongsTail(url, code, source.version, source.publishedAt).catch(
          (error: unknown) => {
            if (
              error instanceof UnpublishedTail ||
              error instanceof ChartPartFetchError ||
              error instanceof ChartPartValidationError
            )
              return null;
            throw error;
          },
        );
        if (!file) {
          console.warn(`[charts] unavailable ranks for ${code}`);
          missing.add(code);
          return;
        }
        country.tracks.push(...file.tracks);
      }),
    );
  }
  bakeSpread(countries, missing.size === 0);
  bakeGem(countries, [...missing]);
  for (const [code, source] of entries) {
    const country = countries[code];
    const prior = chart.countries[code].localGem;
    if (prior?.commentary && country.localGem && sameTrack(prior, country.localGem)) {
      country.localGem.commentary = prior.commentary;
    }
    const tail = country.tracks.splice(EAGER_TRACK_COUNT);
    source.spread = missing.size ? null : tail.map((track) => track.spread ?? 1);
  }
  const entry = { packed: packChart(JSON.stringify({ ...chart, countries })), sources };
  if (missing.size) throw new IncompleteCatalogue(entry);
  return entry;
}

const fillCatalogue = unstable_cache(
  async (url: string) => {
    const live = await fetchCharts(url);
    const path = releasePath(live);
    let versions: SongVersions = {};
    if (path) {
      try {
        versions = await fetchSongReleases(url, path, live);
      } catch (error) {
        if (!(error instanceof ChartPartFetchError || error instanceof ChartPartValidationError))
          throw error;
        throw new IncompleteCatalogue(
          { packed: packChart(JSON.stringify(live)), sources: {} },
          error,
        );
      }
    }
    const { chart, publishedAt, staged } = await completeCatalog(live, () =>
      fetchCharts(new URL(INITIAL_CHARTS, url).href),
    );
    const sources: Record<string, SongSource> = {};
    const recovering: string[] = [];
    for (const [code, time] of Object.entries(publishedAt)) {
      const version = versions[code];
      if (typeof version === 'object') recovering.push(code);
      const country = live.countries[code];
      sources[code] = {
        ...songSnapshot(version, time),
        fromLiveChart: typeof version !== 'object' && !!country?.valid && country.tracks.length > 0,
      };
    }
    if (staged || recovering.length) return combineRankings(url, chart, sources, recovering);
    return { packed: packChart(JSON.stringify(chart)), sources };
  },
  ['published-song-versions', COUNTRIES.map(({ code }) => code).join('-')],
  { tags: [MUSIC_CHARTS_TAG], revalidate: 86400 },
);

async function packedCharts(url: string, requireSources: boolean) {
  try {
    return await fillCatalogue(url);
  } catch (error) {
    if (!(error instanceof IncompleteCatalogue)) throw error;
    if (requireSources && error.sourceError) throw error.sourceError;
    // A partial chart must also stay out of the prerendered route.
    await connection();
    return error.entry;
  }
}

export async function cachedCharts(url: string): Promise<ChartFile> {
  return JSON.parse(unpackChart((await packedCharts(url, false)).packed)) as ChartFile;
}

export async function songSource(url: string, code: string): Promise<SongSource | undefined> {
  return (await packedCharts(url, true)).sources[code];
}
