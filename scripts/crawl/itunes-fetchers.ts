import { ApplePlaylistsError, type ApplePlaylist, type fetchPlaylists } from './apple-playlists';
import { AppleRssError, type AppleRssTrack } from './apple-rss';
import { withLookupRetry, type BatchLookup } from './lookup-retry';
import { withRetry } from './retry';
import type { Throttle } from './throttle';

export interface ItunesFetchers {
  fetchRss: (cc: string) => Promise<AppleRssTrack[]>;
  fetchPlaylists: (cc: string) => Promise<ApplePlaylist[]>;
  lookupTracks: BatchLookup;
}

// Only shorten feeds with a verified depth limit. A transient 500 elsewhere must not shrink a chart.
const FALLBACK_DEPTHS = new Map([
  ['dm', 50],
  ['gd', 50],
  ['gm', 50],
  ['gw', 50],
  ['lc', 25],
  ['ms', 2],
  ['td', 50],
]);

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Composes both iTunes fetchers over ONE shared throttle, with the retry
 * wrapped around the throttled call so every attempt, not every logical fetch,
 * takes its own slot. Composing the other way lets one slot issue three
 * requests under a failure storm, tripling the per-IP budget the throttle gap
 * encodes and feeding the very rate-limiting being retried.
 */
export function createItunesFetchers(deps: {
  fetchRss: (cc: string) => Promise<AppleRssTrack[]>;
  fetchPlaylists: typeof fetchPlaylists;
  lookupTracks: BatchLookup;
  throttle: Throttle;
  sleep?: (ms: number) => Promise<void>;
}): ItunesFetchers {
  const { throttle } = deps;
  const sleep = deps.sleep ?? defaultSleep;
  return {
    fetchRss: (cc) =>
      withRetry(() => throttle(() => deps.fetchRss(cc)), {
        retries: 2,
        backoffMs: 500,
        sleep,
        shouldRetry: (err) => err instanceof AppleRssError,
      }),
    fetchPlaylists: (cc) => {
      let depth: number | undefined;
      const fetchFeed = async () => {
        try {
          return await deps.fetchPlaylists(cc, { depth });
        } catch (err) {
          if (err instanceof ApplePlaylistsError && err.status === 500)
            depth = FALLBACK_DEPTHS.get(cc);
          throw err;
        }
      };
      return withRetry(() => throttle(fetchFeed), {
        retries: 2,
        backoffMs: 500,
        sleep,
        shouldRetry: (err) => err instanceof ApplePlaylistsError,
      });
    },
    lookupTracks: withLookupRetry((ids, cc) => throttle(() => deps.lookupTracks(ids, cc)), {
      sleep,
    }),
  };
}
