import { COUNTRIES, type Region } from '@/lib/countries';

const REGION_ORDER: readonly Region[] = ['Americas', 'Europe', 'Africa', 'Asia', 'Oceania'];

function searchableName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '');
}

const COUNTRIES_BY_REGION = REGION_ORDER.map((region) => ({
  region,
  countries: COUNTRIES.filter((country) => country.region === region)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((country) => ({ ...country, searchName: searchableName(country.name) })),
}));

export type Browse = Region | 'all' | null;

export function findDrawerCountries(
  browse: Browse,
  query: string,
  drawableCodes: readonly string[],
  currentCode: string | null,
) {
  // An empty set is also the store's loading state. Keep navigation available
  // until the chart publishes its markets, and never remove the current one.
  const available = new Set(drawableCodes);
  const search = searchableName(query).trim();
  const words = search.split(/\s+/);
  const groups = COUNTRIES_BY_REGION.filter(
    ({ region }) => Boolean(search) || browse === 'all' || browse === region,
  )
    .map(({ region, countries }) => ({
      region,
      countries: countries.filter(
        (country) =>
          (available.size === 0 || country.code === currentCode || available.has(country.code)) &&
          (country.code === search || words.every((word) => country.searchName.includes(word))),
      ),
    }))
    .filter(({ countries }) => countries.length > 0);
  const results = groups.flatMap(({ countries }) => countries);
  const showResults = Boolean(search) || browse !== null;

  return { search, groups, results, showResults };
}
