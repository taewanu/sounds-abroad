import type { ChartRef } from '@/lib/chart-ref';
import { BASE_COUNTRIES, COUNTRIES, type Region } from '@/lib/countries';

const BASE_CODES = new Set(BASE_COUNTRIES.map(({ code }) => code));
const REGION_ORDER: readonly Region[] = ['Americas', 'Europe', 'Africa', 'Asia', 'Oceania'];

function searchableName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '');
}

export const COUNTRIES_BY_REGION = REGION_ORDER.map((region) => ({
  region,
  countries: COUNTRIES.filter((country) => country.region === region)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((country) => ({ ...country, searchName: searchableName(country.name) })),
}));

export function findDrawerCountries(
  regionFilter: Region | null,
  query: string,
  pickerCharts: ReadonlyMap<string, ChartRef> | null,
  currentCode: string | null,
) {
  const search = searchableName(query).trim();
  const words = search.split(/\s+/);
  const groups = COUNTRIES_BY_REGION.filter(
    ({ region }) => !regionFilter || region === regionFilter,
  )
    .map(({ region, countries }) => ({
      region,
      countries: countries.filter(
        (country) =>
          ((country.code === currentCode && BASE_CODES.has(country.code)) ||
            (pickerCharts ?? BASE_CODES).has(country.code)) &&
          (country.code === search || words.every((word) => country.searchName.includes(word))),
      ),
    }))
    .filter(({ countries }) => countries.length > 0);
  const results = groups.flatMap(({ countries }) => countries);
  return { search, groups, results };
}
