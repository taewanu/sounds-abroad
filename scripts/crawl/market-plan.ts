import { ChartFileSchema, type ChartFile } from '../../src/lib/chart-schema';
import { activeCountries, BASE_COUNTRIES, type CountryEntry } from '../../src/lib/countries';
import { EXPANSION_COUNTRIES } from '../../src/lib/expansion-countries';
import { getJsonSnapshot } from '../lib/object-store';
import {
  DATA_CACHE_HEADROOM,
  DATA_CACHE_TARGET_SIZE,
  dataCacheEntrySize,
} from './data-cache-entry';
import { BLOB_PATHNAME, uploadCharts } from './upload-blob';

const INITIAL_BATCH_SIZE = 5;
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Vancouver',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function planMarkets(previous: ChartFile | null, now: Date, lastAttempt?: string) {
  if (!previous)
    return {
      countries: BASE_COUNTRIES,
      additions: EXPANSION_COUNTRIES.slice(0, INITIAL_BATCH_SIZE),
    };
  const published = Object.keys(previous.countries);
  const countries = activeCountries(published);
  const known = new Set(countries.map(({ code }) => code));
  if (published.some((code) => !known.has(code))) {
    throw new Error(
      'Published chart contains a country outside this checkout. Update before publishing.',
    );
  }
  const pending = EXPANSION_COUNTRIES.filter(({ code }) => !known.has(code));
  const initial = !lastAttempt && countries.length === BASE_COUNTRIES.length;
  const day = calendar.format(now);
  const last = lastAttempt ?? calendar.format(new Date(previous.lastUpdated));
  const additions: CountryEntry[] = [];
  if (pending.length && (initial || last < day)) {
    const room = DATA_CACHE_TARGET_SIZE - dataCacheEntrySize(JSON.stringify(previous));
    const limit = Math.min(
      Math.floor(room / DATA_CACHE_HEADROOM),
      initial ? INITIAL_BATCH_SIZE : 1,
    );
    if (limit < 1) {
      console.warn('[crawl] market expansion paused for cache headroom');
    } else if (initial) {
      additions.push(...pending.slice(0, limit));
    } else {
      // Rotate past a storefront that repeatedly fails its first playable crawl.
      const rotation = Number(day.replace(/\D/g, ''));
      additions.push(pending[rotation % pending.length]);
    }
  }
  return { countries, additions };
}

export async function loadCrawlPlan() {
  const { value, etag, metadata } = await getJsonSnapshot(BLOB_PATHNAME);
  const previous = etag === null ? null : ChartFileSchema.parse(value);
  const startedAt = new Date();
  const priorDate = metadata?.['expansion-date'];
  const plan = planMarkets(previous, startedAt, priorDate);
  const lastAttempt = plan.additions.length ? calendar.format(startedAt) : priorDate;
  console.log(
    '[crawl] trying new markets:',
    plan.additions.map(({ code }) => code).join(', ') || 'none',
  );
  return {
    ...plan,
    fetchPrevious: () => Promise.resolve(previous),
    uploadCharts: (chart: ChartFile) => uploadCharts(chart, etag, lastAttempt),
  };
}
