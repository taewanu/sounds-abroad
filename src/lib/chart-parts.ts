import type { ZodType } from 'zod';

import { MUSIC_CHARTS_TAG } from './cache-tags';
import {
  PlaylistFileSchema,
  SongsTailFileSchema,
  type PlaylistFile,
  type SongsTailFile,
} from './chart-schema';
import { chartsStoreHeaders } from './charts-store-fetch';
import { songsFolder, SongReleases } from './song-releases';

/**
 * How long the server waits on the store. Without a bound a hung connection
 * never settles, and a chart waiting on one keeps telling the listener it is
 * loading with no way to fail. Generous against a file of this size, so a slow
 * network still lands.
 */
const READ_TIMEOUT_MS = 10_000;

export class ChartPartFetchError extends Error {
  constructor(
    public readonly part: string,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ChartPartFetchError';
  }
}

export class ChartPartValidationError extends Error {
  constructor(
    public readonly part: string,
    public readonly issues: unknown,
    message: string,
  ) {
    super(message);
    this.name = 'ChartPartValidationError';
  }
}

/**
 * Locates one part of the published charts from the charts URL, since the crawl
 * writes them all into the same store and only the charts URL is configured.
 * Swaps the final segment rather than reassembling the path, so a change of host
 * or prefix carries through untouched.
 */
export function chartPartUrl(chartsUrl: string, folder: string, name: string): string {
  const cut = chartsUrl.lastIndexOf('/');
  if (cut === -1) {
    throw new ChartPartFetchError(name, 0, `Cannot derive a ${folder} URL from "${chartsUrl}"`);
  }
  return `${chartsUrl.slice(0, cut)}/${folder}/${encodeURIComponent(name)}.json`;
}

/**
 * Reads one part of the published charts.
 *
 * Shares the charts cache tag, because one crawl publishes every part, so a
 * revalidation that refreshes the charts must not leave a part behind on the
 * previous generation.
 *
 * A missing part is an ordinary outcome rather than a defect: a country carried
 * forward can advertise more than the latest run rewrote, so callers handle the
 * failure rather than assuming every part is there.
 */
async function fetchChartPart<T>(
  chartsUrl: string,
  folder: string,
  name: string,
  schema: ZodType<T>,
  identifies: (parsed: T) => string,
): Promise<T> {
  const url = chartPartUrl(chartsUrl, folder, name);

  let res: Response;
  try {
    res = await fetch(url, {
      cache: 'force-cache',
      next: { tags: [MUSIC_CHARTS_TAG] },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      headers: chartsStoreHeaders(),
    });
  } catch (err) {
    throw new ChartPartFetchError(
      name,
      0,
      `${folder} fetch failed: ${err instanceof Error ? err.message : 'network error'}`,
    );
  }

  if (!res.ok) {
    throw new ChartPartFetchError(
      name,
      res.status,
      `${folder} fetch failed: ${res.status} ${res.statusText}`,
    );
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch (err) {
    throw new ChartPartFetchError(
      name,
      res.status,
      `${folder} fetch failed: invalid JSON (${err instanceof Error ? err.message : 'parse error'})`,
    );
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ChartPartValidationError(
      name,
      parsed.error.issues,
      `${folder} payload failed schema validation`,
    );
  }

  // The store answers by path, so a payload naming something else means the
  // wrong object was served rather than a merely malformed one.
  const served = identifies(parsed.data);
  if (served !== name) {
    throw new ChartPartValidationError(
      name,
      { served },
      `${folder} payload is for ${served}, not ${name}`,
    );
  }

  return parsed.data;
}

/** Where one country's version of a playlist's track list lives (ADR-0027). */
export function playlistFolder(countryCode: string): string {
  return `playlists/${encodeURIComponent(countryCode)}`;
}

/**
 * Reads one country's version of a playlist's track list (ADR-0027), or the
 * file keyed by id alone when no country is given.
 *
 * Falls back to the id-only file when the country has none: runs before
 * ADR-0027 wrote only those, and they stay in the store, so a chart the payload
 * advertises before a crawl has written its country's file still opens.
 */
export async function fetchPlaylistFile(
  chartsUrl: string,
  playlistId: string,
  countryCode?: string,
): Promise<PlaylistFile> {
  const readFrom = (folder: string) =>
    fetchChartPart(chartsUrl, folder, playlistId, PlaylistFileSchema, (file) => file.id);
  if (countryCode === undefined) return readFrom('playlists');
  try {
    return await readFrom(playlistFolder(countryCode));
  } catch (err) {
    if (!(err instanceof ChartPartFetchError && err.status === 404)) throw err;
    return readFrom('playlists');
  }
}

/** Reads one country's chart beyond the rows that travel eagerly. */
export function fetchSongsTail(
  chartsUrl: string,
  countryCode: string,
  version?: string,
): Promise<SongsTailFile> {
  return fetchChartPart(
    chartsUrl,
    songsFolder(version),
    countryCode,
    SongsTailFileSchema,
    (file) => file.code,
  );
}

export async function fetchSongReleases(url: string, path: string) {
  const res = await fetch(new URL(path, url).href, {
    cache: 'no-store',
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    headers: chartsStoreHeaders(),
  });
  if (!res.ok) throw new ChartPartFetchError(path, 502, 'Could not read song versions');
  const parsed = SongReleases.safeParse(await res.json());
  if (!parsed.success) {
    throw new ChartPartValidationError(path, parsed.error.issues, 'Invalid song versions');
  }
  return parsed.data;
}
