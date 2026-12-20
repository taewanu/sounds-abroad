import { unstable_cache } from 'next/cache';

import { MUSIC_CHARTS_TAG } from './cache-tags';
import { completeCatalog, INITIAL_CHARTS } from './chart-catalog';
import type { ChartFile } from './chart-schema';
import { fetchCharts } from './charts-client';
import { COUNTRIES } from './countries';
import { packChart, unpackChart } from './packed-chart';

const packedCharts = unstable_cache(
  async (url: string) => {
    const live = await fetchCharts(url);
    const { chart, publishedAt } = await completeCatalog(live, () =>
      fetchCharts(new URL(INITIAL_CHARTS, url).href),
    );
    return { packed: packChart(JSON.stringify(chart)), publishedAt };
  },
  ['packed-charts-with-dates', COUNTRIES.map(({ code }) => code).join('-')],
  { tags: [MUSIC_CHARTS_TAG], revalidate: 86400 },
);

export async function cachedCharts(url: string): Promise<ChartFile> {
  return JSON.parse(unpackChart((await packedCharts(url)).packed)) as ChartFile;
}

export async function chartPublishedAt(url: string, code: string): Promise<number | undefined> {
  return (await packedCharts(url)).publishedAt[code];
}
