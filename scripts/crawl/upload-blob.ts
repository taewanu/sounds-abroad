import {
  ChartFileSchema,
  type ChartFile,
  type PlaylistFile,
  type SongsTailFile,
} from '../../src/lib/chart-schema';
import { songsFolder } from '../../src/lib/song-releases';
import { putJson } from '../lib/object-store';
import { dataCacheEntrySize } from './data-cache-entry';

export const BLOB_PATHNAME = 'charts/v1/charts.json';
const PREV_BLOB_PATHNAME = 'charts/v1/charts-prev.json';
const PLAYLIST_BLOB_PREFIX = 'charts/v1/playlists';

export function songsTailPath(code: string, version?: string): string {
  return `charts/v1/${songsFolder(version)}/${code}.json`;
}

/**
 * Publishes compact because the app's tagged read must fit the Next.js data
 * cache, and reports the size of the entry the published body makes there.
 */
export async function uploadCharts(
  chartFile: ChartFile,
  etag: string | null,
): Promise<{ url: string; entrySize: number }> {
  const body = JSON.stringify(ChartFileSchema.parse(chartFile));
  const url = await putJson(BLOB_PATHNAME, body, etag);
  return { url, entrySize: dataCacheEntrySize(body) };
}

/**
 * Snapshots the outgoing charts before the publish overwrites them in place:
 * the worklist's rank-movement triggers (ADR-0007) diff the live charts
 * against this copy, read back via CHARTS_PREV_BLOB_URL.
 */
export async function uploadPreviousCharts(chartFile: ChartFile): Promise<string> {
  return putJson(PREV_BLOB_PATHNAME, JSON.stringify(chartFile));
}

/**
 * Publishes one playlist's track list as its own object (ADR-0016), keyed by
 * country and playlist id: one id serves a different list in each storefront,
 * so each carrying country stores its own (ADR-0027).
 */
export async function uploadPlaylistFile(countryCode: string, file: PlaylistFile): Promise<string> {
  return putJson(`${PLAYLIST_BLOB_PREFIX}/${countryCode}/${file.id}.json`, JSON.stringify(file));
}

/** Publishes one country's chart beyond the eager rows as its own object. */
export async function uploadSongsTail(file: SongsTailFile, version: string): Promise<string> {
  return putJson(songsTailPath(file.code, version), JSON.stringify(file), null);
}
