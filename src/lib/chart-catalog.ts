import { ChartFileSchema, type ChartFile } from './chart-schema';
import { EXPANSION_COUNTRIES } from './expansion-countries';

export const INITIAL_CHARTS = 'catalog/initial.json';

export async function completeCatalog(
  live: ChartFile,
  readInitial: () => Promise<unknown>,
): Promise<ChartFile> {
  const missing = EXPANSION_COUNTRIES.filter(({ code }) => !Object.hasOwn(live.countries, code));
  if (!missing.length) return live;

  const snapshot = await readInitial();
  if (snapshot === null) return live;
  const initial = ChartFileSchema.parse(snapshot);
  const countries = { ...live.countries };
  for (const { code } of missing) {
    const entry = initial.countries[code];
    if (entry) countries[code] = entry;
  }
  return { ...live, countries };
}
