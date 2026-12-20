import { unstable_cache } from 'next/cache';
import { connection } from 'next/server';

import { MUSIC_CHARTS_TAG } from './cache-tags';
import { completeCatalog, INITIAL_CHARTS } from './chart-catalog';
import { fetchSongReleases, fetchSongsTail } from './chart-parts';
import { EAGER_TRACK_COUNT, type ChartFile } from './chart-schema';
import { bakeGem, bakeSpread } from './chart-spread';
import { fetchCharts } from './charts-client';
import { COUNTRIES } from './countries';
import { packChart, unpackChart } from './packed-chart';
import { matchesPublication, releasePath, songSnapshot } from './song-releases';
import { sameTrack } from './track-identity';

interface SongSource {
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
  constructor(readonly entry: CatalogueEntry) {
    super('Song ranks unavailable');
  }
}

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
        const file = await fetchSongsTail(url, code, source.version).catch(() => null);
        if (!file || !matchesPublication(file, code, source.publishedAt)) {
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
    const versions = path ? await fetchSongReleases(url, path) : {};
    const { chart, publishedAt, staged } = await completeCatalog(live, () =>
      fetchCharts(new URL(INITIAL_CHARTS, url).href),
    );
    const sources: Record<string, SongSource> = {};
    const recovering: string[] = [];
    for (const [code, time] of Object.entries(publishedAt)) {
      const version = versions[code];
      if (typeof version === 'object') recovering.push(code);
      if (path && live.countries[code]?.valid && !version) {
        throw new Error('Missing song version for ' + code);
      }
      sources[code] = songSnapshot(version, time);
    }
    if (staged || recovering.length) return combineRankings(url, chart, sources, recovering);
    return { packed: packChart(JSON.stringify(chart)), sources };
  },
  ['published-song-versions', COUNTRIES.map(({ code }) => code).join('-')],
  { tags: [MUSIC_CHARTS_TAG], revalidate: 86400 },
);

async function packedCharts(url: string) {
  try {
    return await fillCatalogue(url);
  } catch (error) {
    if (!(error instanceof IncompleteCatalogue)) throw error;
    // A partial chart must also stay out of the prerendered route.
    await connection();
    return error.entry;
  }
}

export async function cachedCharts(url: string): Promise<ChartFile> {
  return JSON.parse(unpackChart((await packedCharts(url)).packed)) as ChartFile;
}

export async function songSource(url: string, code: string): Promise<SongSource | undefined> {
  return (await packedCharts(url)).sources[code];
}
