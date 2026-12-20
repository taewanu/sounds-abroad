import { completeCatalog, INITIAL_CHARTS } from '../../src/lib/chart-catalog';
import { ChartFileSchema, type ChartFile } from '../../src/lib/chart-schema';
import { COUNTRIES } from '../../src/lib/countries';
import { getJson, getJsonSnapshot } from '../lib/object-store';
import { BLOB_PATHNAME, uploadCharts } from './upload-blob';

export async function loadCrawlPlan() {
  const { value, etag } = await getJsonSnapshot(BLOB_PATHNAME);
  const live = etag === null ? null : ChartFileSchema.parse(value);
  const known = new Set(COUNTRIES.map(({ code }) => code));
  if (live && Object.keys(live.countries).some((code) => !known.has(code))) {
    throw new Error(
      'Published chart contains a country outside this checkout. Update before publishing.',
    );
  }
  const previous =
    live && (await completeCatalog(live, () => getJson('charts/v1/' + INITIAL_CHARTS)));
  return {
    countries: COUNTRIES,
    fetchPrevious: () => Promise.resolve(previous),
    uploadCharts: (chart: ChartFile) => uploadCharts(chart, etag),
  };
}
