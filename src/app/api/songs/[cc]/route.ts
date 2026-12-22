import * as Sentry from '@sentry/nextjs';

import {
  CHART_PUBLISHED_AT,
  CHART_LIFETIME,
  MISCONFIGURED_MESSAGE,
  NEVER_STORE,
  json,
} from '@/lib/api-response';
import { MUSIC_CHARTS_TAG } from '@/lib/cache-tags';
import { cachedSongsTail, songSource, UnpublishedTail } from '@/lib/cached-charts';
import { ChartPartFetchError, ChartPartValidationError } from '@/lib/chart-parts';
import { ChartsFetchError, ChartsValidationError } from '@/lib/charts-client';

export const runtime = 'nodejs';

/**
 * Serves one country's chart beyond the rows that travel eagerly.
 *
 * The read goes through here rather than straight from the page because the
 * store answers without a cross-origin header and its location is server-only
 * configuration. Routing it also keeps the charts cache tag on the read, so a
 * crawl revalidation refreshes every part together.
 */
export async function readSongsTail(
  _req: Request,
  { params }: { params: Promise<{ cc: string }> },
): Promise<Response> {
  const { cc } = await params;
  if (!/^[a-z]{2}$/.test(cc)) {
    return json({ error: 'not a country code' }, 400, CHART_LIFETIME);
  }

  const chartsUrl = process.env.CHARTS_BLOB_URL;
  if (!chartsUrl) {
    Sentry.captureMessage(MISCONFIGURED_MESSAGE, 'error');
    return json({ error: 'not configured' }, 500, NEVER_STORE);
  }

  try {
    const source = await songSource(chartsUrl, cc);
    if (!source) return json({ error: 'no deeper chart' }, 404, CHART_LIFETIME);
    const file = await cachedSongsTail(chartsUrl, cc, source.version, source.publishedAt);
    if (source.spread === null)
      return json(
        { ...file, tracks: file.tracks.map((track) => ({ ...track, spread: undefined })) },
        200,
        NEVER_STORE,
      );
    if (source.spread) {
      const counts = source.spread;
      if (counts.length !== file.tracks.length) {
        return json({ error: 'inconsistent chart' }, 502, NEVER_STORE);
      }
      return json(
        { ...file, tracks: file.tracks.map((track, i) => ({ ...track, spread: counts[i] })) },
        200,
        CHART_LIFETIME,
      );
    }
    // Recovered and staged rankings above can combine publications, so only mark a direct match.
    const response = json(file, 200, CHART_LIFETIME);
    response.headers.set(CHART_PUBLISHED_AT, String(source.publishedAt));
    return response;
  } catch (err) {
    if (err instanceof UnpublishedTail) return json({ error: 'no deeper chart' }, 404, NEVER_STORE);
    if (err instanceof ChartPartFetchError && err.part === cc && err.status === 404) {
      return json({ error: 'no deeper chart' }, 404, CHART_LIFETIME);
    }
    if (
      err instanceof ChartPartFetchError ||
      err instanceof ChartPartValidationError ||
      err instanceof ChartsFetchError ||
      err instanceof ChartsValidationError
    ) {
      Sentry.addBreadcrumb({
        category: 'songs',
        level: 'warning',
        message: 'songs.upstream_failed',
        data: { country: cc, tag: MUSIC_CHARTS_TAG },
      });
      return json({ error: 'upstream failed' }, 502, NEVER_STORE);
    }
    throw err;
  }
}

export { readSongsTail as GET };
