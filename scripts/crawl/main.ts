import { COUNTRIES } from '../../src/lib/countries';
import { assertObjectStoreEnv } from '../lib/object-store';
import { fetchPlaylists } from './apple-playlists';
import { fetchAppleRss } from './apple-rss';
import { releaseStoppedLocalCrawl, withCrawlLease } from './crawl-lease';
import { createItunesFetchers } from './itunes-fetchers';
import { lookupTracks } from './itunes-lookup';
import { loadCrawlPlan } from './market-plan';
import { fetchPlaylistPage } from './playlist-page';
import { crawlAll, crawlCountry, throwPostPublishFaults, type SpotifyResolution } from './run';
import { createSpotifyResolver } from './spotify-resolve';
import { createPlaylistPageThrottle, createSpotifyThrottle, createThrottle } from './throttle';
import { uploadPlaylistFile, uploadPreviousCharts, uploadSongsTail } from './upload-blob';

// Spotify resolution for local debug: enabled only when both credentials are in
// .env.local; otherwise links fall back to the search URL, same as production.
function spotifyFromEnv(signal?: AbortSignal): SpotifyResolution | undefined {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) return undefined;
  return {
    resolve: createSpotifyResolver({ clientId, clientSecret }),
    throttle: createSpotifyThrottle(signal),
  };
}

async function main(): Promise<void> {
  const cc = process.argv[2];
  if (cc === '--release-stopped-local') {
    const id = process.argv[3];
    if (!id) throw new Error('Provide the stopped local crawl’s lease ID.');
    await releaseStoppedLocalCrawl(id);
    return;
  }
  if (cc) {
    await runSingleCountry(cc);
    return;
  }
  await runAllCountries();
}

async function runSingleCountry(cc: string): Promise<void> {
  const entry = COUNTRIES.find((c) => c.code === cc);
  if (!entry) {
    throw new Error(
      `Unknown country code "${cc}". Known: ${COUNTRIES.map((c) => c.code).join(', ')}`,
    );
  }

  const itunes = createItunesFetchers({
    fetchRss: fetchAppleRss,
    fetchPlaylists,
    lookupTracks,
    throttle: createThrottle(),
  });
  console.log(`[crawl ${cc}] starting single-country debug crawl...`);
  const { country } = await crawlCountry({
    cc,
    name: entry.name,
    fetchRss: itunes.fetchRss,
    lookupTracks: itunes.lookupTracks,
    spotify: spotifyFromEnv(),
  });
  console.log(`[crawl ${cc}] ${country.tracks.length} tracks (valid=${country.valid})`);
  console.log('[crawl] (dry run: no upload, no revalidate)');
  console.log(JSON.stringify({ [cc]: country }, null, 2));
}

async function runAllCountries(): Promise<void> {
  assertObjectStoreEnv('Run with: pnpm crawl (loads .env.local via tsx --env-file).');
  const result = await withCrawlLease(async (signal) => {
    const itunes = createItunesFetchers({
      fetchRss: fetchAppleRss,
      fetchPlaylists,
      lookupTracks,
      throttle: createThrottle(undefined, signal),
    });
    const pageThrottle = createPlaylistPageThrottle(signal);
    return crawlAll({
      signal,
      ...(await loadCrawlPlan()),
      playlistAxis: {
        fetchPlaylists: itunes.fetchPlaylists,
        fetchPlaylistPage: (id, url) => pageThrottle(() => fetchPlaylistPage(id, url)),
        uploadPlaylistFile,
      },
      fetchRss: itunes.fetchRss,
      lookupTracks: itunes.lookupTracks,
      spotify: spotifyFromEnv(signal),
      uploadSongsTail,
      uploadPrevious: async (chartFile) => {
        try {
          await uploadPreviousCharts(chartFile);
        } catch (err) {
          console.warn(
            `[crawl] prev snapshot write failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      },
      // Local debug entry never hits production revalidate; cron.ts injects the real one.
      // oxlint-disable-next-line typescript/require-await -- a no-op standing in for the async revalidate dependency
      triggerRevalidate: async () => {
        console.log('[crawl] revalidate skipped (local debug)');
      },
    });
  });
  throwPostPublishFaults(result.postPublishFaults);
}

await main();
