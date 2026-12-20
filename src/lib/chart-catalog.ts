import type { ChartFile } from './chart-schema';
import { EXPANSION_COUNTRIES } from './expansion-countries';

export const INITIAL_CHARTS = 'catalog/initial.json';

export async function completeCatalog(
  live: ChartFile,
  readInitial: () => Promise<ChartFile | null>,
) {
  const countries = { ...live.countries };
  const publishedAt: Record<string, number> = {};
  for (const [code, chart] of Object.entries(countries)) {
    if (chart.valid && chart.tracks.length) publishedAt[code] = Date.parse(live.lastUpdated);
  }
  const missing = EXPANSION_COUNTRIES.filter(({ code }) => !Object.hasOwn(publishedAt, code));
  let staged = false;
  if (missing.length) {
    const initial = await readInitial().catch(() => {
      console.warn('Initial charts unavailable. Using published charts only.');
      return null;
    });
    if (initial) {
      for (const { code } of missing) {
        const chart = initial.countries[code];
        if (!chart?.valid || !chart.tracks.length) continue;
        staged = true;
        const liveCountry = live.countries[code];
        countries[code] =
          liveCountry?.playlistsValid === undefined
            ? chart
            : {
                ...chart,
                playlists: liveCountry.playlists,
                playlistsValid: liveCountry.playlistsValid,
              };
        publishedAt[code] = Date.parse(initial.lastUpdated);
      }
    }
  }
  return { chart: { ...live, countries }, publishedAt, staged };
}
