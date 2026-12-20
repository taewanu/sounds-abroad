import './sentry-init';
import * as Sentry from '@sentry/node';

import {
  fetchCommentaryStore,
  withCommentaryDegradationSignal,
} from '../commentary/fetch-commentary';
import { assertObjectStoreEnv } from '../lib/object-store';
import { fetchPlaylists } from './apple-playlists';
import { fetchAppleRss } from './apple-rss';
import { withCrawlLease } from './crawl-lease';
import { crawlSlotTime } from './crawl-slot';
import { createItunesFetchers } from './itunes-fetchers';
import { lookupTracks } from './itunes-lookup';
import { loadCrawlPlan } from './market-plan';
import { fetchPlaylistPage } from './playlist-page';
import { triggerRevalidate } from './revalidate-trigger';
import { crawlAll, summarizeValidity, throwPostPublishFaults, type SpotifyResolution } from './run';
import { createSpotifyResolver } from './spotify-resolve';
import { crawlWithHeartbeat } from './staleness-monitor';
import { createPlaylistPageThrottle, createSpotifyThrottle, createThrottle } from './throttle';
import { uploadPlaylistFile, uploadPreviousCharts } from './upload-blob';

assertObjectStoreEnv('Set them as workflow secrets.');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const spotifyClientId = process.env.SPOTIFY_CLIENT_ID;
const spotifyClientSecret = process.env.SPOTIFY_CLIENT_SECRET;
const commentaryUrl = process.env.COMMENTARY_BLOB_URL;
if (!commentaryUrl) {
  console.warn('[crawl] COMMENTARY_BLOB_URL not set: commentary will not be baked this run.');
}

async function crawlAndPublish(): Promise<void> {
  const slotTime = await crawlSlotTime(sleep);
  const result = await withCrawlLease(async (signal) => {
    const spotify: SpotifyResolution | undefined =
      spotifyClientId && spotifyClientSecret
        ? {
            resolve: createSpotifyResolver({
              clientId: spotifyClientId,
              clientSecret: spotifyClientSecret,
            }),
            throttle: createSpotifyThrottle(signal),
          }
        : undefined;
    if (!spotify) {
      console.warn(
        '[crawl] SPOTIFY_CLIENT_ID/SECRET not set: Spotify links fall back to search URLs.',
      );
    }
    const itunes = createItunesFetchers({
      fetchRss: fetchAppleRss,
      fetchPlaylists,
      lookupTracks,
      throttle: createThrottle(undefined, signal),
      sleep,
    });
    // Feed requests share the iTunes limit, while playlist pages use a separate host.
    const pageThrottle = createPlaylistPageThrottle(signal);
    return crawlAll({
      signal,
      ...(await loadCrawlPlan(slotTime)),
      playlistAxis: {
        fetchPlaylists: itunes.fetchPlaylists,
        fetchPlaylistPage: (id, url) => pageThrottle(() => fetchPlaylistPage(id, url)),
        uploadPlaylistFile,
      },
      fetchRss: itunes.fetchRss,
      lookupTracks: itunes.lookupTracks,
      spotify,
      // A missed snapshot delays movement comparisons but should not block fresh charts.
      uploadPrevious: async (chartFile) => {
        try {
          await uploadPreviousCharts(chartFile);
        } catch (err) {
          console.warn(
            `[crawl] prev snapshot write failed: ${err instanceof Error ? err.message : String(err)}`,
          );
          Sentry.captureMessage('charts:prev-snapshot-failed', {
            level: 'warning',
            extra: { run_id: process.env.GITHUB_RUN_ID },
          });
        }
      },
      triggerRevalidate,
      fetchCommentary: commentaryUrl
        ? withCommentaryDegradationSignal(
            () => fetchCommentaryStore(commentaryUrl),
            () => {
              console.warn('[crawl] commentary store unreadable: bake skipped this run.');
              Sentry.captureMessage('commentary:unavailable', {
                level: 'warning',
                extra: { run_id: process.env.GITHUB_RUN_ID },
              });
            },
          )
        : undefined,
    });
  });

  const summary = summarizeValidity(result.chartFile);
  Sentry.captureMessage('charts:published', {
    level: 'info',
    extra: {
      run_id: process.env.GITHUB_RUN_ID,
      country_count: summary.total,
      valid_count: summary.validCount,
      baked_commentary_rows: result.bakedCommentaryRows,
      carried_codes: result.carriedCodes,
      carried_playlist_codes: result.carriedPlaylistCodes,
      invalid_playlist_codes: result.invalidPlaylistCodes,
      lookups_requested: result.lookups.requested,
      lookups_resolved: result.lookups.resolved,
      blob_url: result.url,
    },
  });
  // Carried songs and playlists can both be stale even when every entry is valid.
  const degraded =
    summary.invalidCodes.length > 0 ||
    result.carriedCodes.length > 0 ||
    result.carriedPlaylistCodes.length > 0 ||
    result.invalidPlaylistCodes.length > 0;
  if (degraded) {
    Sentry.captureMessage('charts:degraded', {
      level: 'warning',
      extra: {
        run_id: process.env.GITHUB_RUN_ID,
        invalid_codes: summary.invalidCodes,
        carried_codes: result.carriedCodes,
        carried_playlist_codes: result.carriedPlaylistCodes,
        invalid_playlist_codes: result.invalidPlaylistCodes,
        valid_count: summary.validCount,
        country_count: summary.total,
      },
    });
  }
  throwPostPublishFaults(result.postPublishFaults);
}

// Flush before process exit so Sentry receives the final check-in.
try {
  await crawlWithHeartbeat(crawlAndPublish, Sentry);
} finally {
  await Sentry.flush(5000);
}
