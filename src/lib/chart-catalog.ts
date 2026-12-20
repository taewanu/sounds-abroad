import { ChartFileSchema, type ChartFile } from './chart-schema';
import { EXPANSION_COUNTRIES } from './expansion-countries';

export const INITIAL_CHARTS = 'catalog/initial.json';

export async function completeCatalog(
  live: ChartFile,
  readInitial: () => Promise<unknown>,
): Promise<ChartFile> {
  const missing = EXPANSION_COUNTRIES.filter(({ code }) => {
    const chart = live.countries[code];
    return !chart?.valid || !chart.tracks.length;
  });
  if (!missing.length) return live;

  let initial: ChartFile;
  try {
    const snapshot = await readInitial();
    if (snapshot === null) return live;
    initial = ChartFileSchema.parse(snapshot);
  } catch {
    console.warn('Initial charts unavailable. Using published charts only.');
    return live;
  }
  const countries = { ...live.countries };
  for (const { code } of missing) {
    const entry = initial.countries[code];
    if (entry?.valid && entry.tracks.length) countries[code] = entry;
  }
  return { ...live, countries };
}
