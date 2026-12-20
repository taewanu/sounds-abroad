import { unstable_cache } from 'next/cache';

import { MUSIC_CHARTS_TAG } from './cache-tags';
import { completeCatalog, INITIAL_CHARTS } from './chart-catalog';
import type { ChartFile } from './chart-schema';
import { ChartsFetchError, fetchCharts } from './charts-client';
import { COUNTRIES } from './countries';
import { packChart, unpackChart } from './packed-chart';

const packedCharts = unstable_cache(
  async (url: string) => {
    const live = await fetchCharts(url);
    const catalog = await completeCatalog(live, async () => {
      try {
        return await fetchCharts(new URL(INITIAL_CHARTS, url).href);
      } catch (error) {
        if (error instanceof ChartsFetchError && error.status === 404) return null;
        throw error;
      }
    });
    return packChart(JSON.stringify(catalog));
  },
  ['packed-charts', COUNTRIES.map(({ code }) => code).join('-')],
  { tags: [MUSIC_CHARTS_TAG], revalidate: 86400 },
);

export async function cachedCharts(url: string): Promise<ChartFile> {
  return JSON.parse(unpackChart(await packedCharts(url))) as ChartFile;
}
