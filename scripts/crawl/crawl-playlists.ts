import type {
  Playlist,
  PlaylistFile,
  PlaylistTrack as ChartPlaylistTrack,
} from '../../src/lib/chart-schema';
import { spotifySearchUrl } from '../../src/lib/spotify-search-url';
import type { ApplePlaylist } from './apple-playlists';
import type { LookupTally } from './itunes-lookup';
import type { BatchLookup } from './lookup-retry';
import { PlaylistPageError, type PlaylistTrack } from './playlist-page';
import { resolvePreviewUrls } from './preview-urls';

/**
 * Share of a country's page fetches that may fail before the run stops treating
 * them as ordinary churn. Playlists are deleted and replaced constantly, so a
 * handful of failures is expected; most of them failing together is the
 * undocumented page contract breaking, which ADR-0015 requires be loud.
 */
const CONTRACT_BREAK_SHARE = 0.5;
const PAGE_CONCURRENCY = 4;

export interface PlaylistAxisDeps {
  signal?: AbortSignal;
  fetchPlaylistPage: (playlistId: string, appleUrl: string) => Promise<PlaylistTrack[]>;
  lookupTracks: BatchLookup;
}

export interface CountryPlaylistsResult {
  /** This run's metadata, keyed by playlist id. Ordering is the caller's. */
  byId: Map<string, Playlist>;
  files: PlaylistFile[];
  /**
   * Playlists selected this run whose page did not parse.
   *
   * Every one of these came out of today's feed, so the playlist exists and
   * only the fetch failed. That makes the failure transient by construction,
   * which is what lets the caller republish the previous run's entry instead
   * of dropping the chart for a day.
   */
  failedIds: string[];
  pagesAttempted: number;
  lookups: LookupTally;
}

/**
 * True when a country's page failures look like a broken contract rather than
 * ordinary playlist churn. Called with a country's tallies; the crawl decides
 * what to do with the answer.
 */
export function isContractBroken(
  pagesAttempted: number,
  pageFailures: number,
  share = CONTRACT_BREAK_SHARE,
): boolean {
  if (pagesAttempted === 0) return false;
  return pageFailures / pagesAttempted > share;
}

/**
 * Builds one country's playlist axis: scrapes the selected playlists, resolves
 * their previews, and returns the metadata for the chart selector alongside
 * the per-playlist track files.
 *
 * Selection happens before this runs, because spread needs every storefront's
 * feed and spread is what decides which pages are worth fetching (ADR-0015).
 */
export async function crawlCountryPlaylists(
  cc: string,
  selected: readonly ApplePlaylist[],
  deps: PlaylistAxisDeps,
  now: () => Date,
): Promise<CountryPlaylistsResult> {
  const byId = new Map<string, Playlist>();
  const files: PlaylistFile[] = [];
  const failedIds: string[] = [];

  const scraped: { playlist: ApplePlaylist; tracks: PlaylistTrack[] }[] = [];
  for (let i = 0; i < selected.length; i += PAGE_CONCURRENCY) {
    const batch = selected.slice(i, i + PAGE_CONCURRENCY);
    const pages = await Promise.allSettled(
      batch.map(async (playlist) => {
        deps.signal?.throwIfAborted();
        return deps.fetchPlaylistPage(playlist.id, playlist.appleUrl);
      }),
    );
    for (const [index, page] of pages.entries()) {
      const playlist = batch[index];
      if (page.status === 'fulfilled') {
        scraped.push({ playlist, tracks: page.value });
        continue;
      }
      const err: unknown = page.reason;
      if (!(err instanceof PlaylistPageError)) throw err;
      failedIds.push(playlist.id);
      console.warn(`[crawl ${cc}] playlist page ${err.kind} for ${playlist.id}: ${err.message}`);
    }
  }

  const ids = new Set(scraped.flatMap((s) => s.tracks.map((t) => t.id)));
  const { previews, lookups } = await resolvePreviewUrls(
    [...ids],
    cc,
    deps.lookupTracks,
    'playlist lookup',
    deps.signal,
  );

  for (const { playlist, tracks: pageTracks } of scraped) {
    const tracks: ChartPlaylistTrack[] = pageTracks.map((track) => ({
      rank: track.rank,
      name: track.name,
      artist: track.artist,
      previewUrl: previews.get(track.id) ?? null,
      artworkUrl: track.artworkUrl,
      appleUrl: track.appleUrl,
      spotifyUrl: spotifySearchUrl(track.name, track.artist),
    }));

    byId.set(playlist.id, { id: playlist.id, name: playlist.name });

    files.push({
      id: playlist.id,
      lastUpdated: now().toISOString(),
      tracks,
    });
  }

  return {
    byId,
    files,
    failedIds,
    pagesAttempted: selected.length,
    lookups,
  };
}
