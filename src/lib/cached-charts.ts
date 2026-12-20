import { unstable_cache } from 'next/cache';

import { MUSIC_CHARTS_TAG } from './cache-tags';
import { completeCatalog, INITIAL_CHARTS } from './chart-catalog';
import { fetchSongReleases, fetchSongsTail } from './chart-parts';
import { EAGER_TRACK_COUNT, type ChartFile } from './chart-schema';
import { bakeGem, bakeSpread } from './chart-spread';
import { fetchCharts } from './charts-client';
import { COUNTRIES } from './countries';
import { packChart, unpackChart } from './packed-chart';
import { releasePath } from './song-releases';
import { sameTrack } from './track-identity';

interface SongSource {
  publishedAt: number;
  version?: string;
  spread?: number[];
}

const TAIL_BATCH_SIZE = 12;

async function combineRankings(url: string, chart: ChartFile, sources: Record<string, SongSource>) {
  const entries = Object.entries(sources);
  const countries = structuredClone(chart.countries);
  for (let i = 0; i < entries.length; i += TAIL_BATCH_SIZE) {
    await Promise.all(
      entries.slice(i, i + TAIL_BATCH_SIZE).map(async ([code, source]) => {
        const country = countries[code];
        if (country.tracks.length < EAGER_TRACK_COUNT) return;
        const file = await fetchSongsTail(url, code, source.version).catch(() => null);
        if (!file || Date.parse(file.lastUpdated) > source.publishedAt) {
          console.warn(`[charts] unavailable ranks for ${code} during initial publication`);
          delete sources[code];
          return;
        }
        country.tracks.push(...file.tracks);
      }),
    );
  }
  bakeSpread(countries);
  bakeGem(
    countries,
    entries.filter(([code]) => !sources[code]).map(([code]) => code),
  );
  for (const [code, source] of entries) {
    const country = countries[code];
    const prior = chart.countries[code].localGem;
    if (prior?.commentary && country.localGem && sameTrack(prior, country.localGem)) {
      country.localGem.commentary = prior.commentary;
    }
    source.spread = country.tracks.splice(EAGER_TRACK_COUNT).map((track) => track.spread ?? 1);
  }
  return { ...chart, countries };
}

const packedCharts = unstable_cache(
  async (url: string) => {
    const live = await fetchCharts(url);
    const path = releasePath(live);
    const versions = path ? await fetchSongReleases(url, path) : {};
    const { chart, publishedAt, staged } = await completeCatalog(live, () =>
      fetchCharts(new URL(INITIAL_CHARTS, url).href),
    );
    const sources: Record<string, SongSource> = {};
    for (const [code, time] of Object.entries(publishedAt)) {
      const version = versions[code];
      if (path && live.countries[code]?.valid && !version) {
        throw new Error('Missing song version for ' + code);
      }
      sources[code] = { publishedAt: time, version };
    }
    const result = staged ? await combineRankings(url, chart, sources) : chart;
    return { packed: packChart(JSON.stringify(result)), sources };
  },
  ['published-song-versions', COUNTRIES.map(({ code }) => code).join('-')],
  { tags: [MUSIC_CHARTS_TAG], revalidate: 86400 },
);

export async function cachedCharts(url: string): Promise<ChartFile> {
  return JSON.parse(unpackChart((await packedCharts(url)).packed)) as ChartFile;
}

export async function songSource(url: string, code: string): Promise<SongSource | undefined> {
  return (await packedCharts(url)).sources[code];
}
