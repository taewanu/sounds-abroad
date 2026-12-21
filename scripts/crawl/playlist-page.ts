import { z } from 'zod';

import {
  APPLE_STOREFRONT_HOST,
  AppleArtworkUrlSchema,
  AppleStorefrontUrlSchema,
} from '../../src/lib/url-schema';
import { guardedFetch, RefusedTargetError } from '../lib/outbound-fetch';
import { createPlaylistPageThrottle } from './throttle';

export interface PlaylistTrack {
  rank: number;
  id: string;
  name: string;
  artist: string;
  appleUrl: string;
  artworkUrl: string;
}

export type PlaylistPageErrorKind =
  | 'network'
  | 'http'
  | 'missing-block'
  | 'json'
  | 'shape'
  | 'refused';

export class PlaylistPageError extends Error {
  constructor(
    public readonly playlistId: string,
    public readonly kind: PlaylistPageErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'PlaylistPageError';
  }
}

export interface FetchPlaylistPageOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

const ARTWORK_SIZE = 600;

/**
 * The block Apple embeds its page state in. Undocumented and unversioned, which
 * is why a break here has to be detectable rather than merely survivable: see
 * ADR-0015. This constant is the single point that a rename would move.
 */
const SERVER_DATA_BLOCK =
  /<script type="application\/json" id="serialized-server-data">([\s\S]*?)<\/script>/;

/** The section holding the playlist's tracks, among header/footer/spacer kinds. */
const TRACK_SECTION_KIND = 'trackLockup';

const TrackLockupSchema = z.object({
  title: z.string().min(1),
  artistName: z.string().min(1),
  contentDescriptor: z.object({
    identifiers: z.object({ storeAdamID: z.string().min(1) }),
    url: AppleStorefrontUrlSchema,
  }),
  artwork: z.object({
    // Still a template here, its dimensions unfilled. The placeholders sit in
    // the final path segment, so the host is checkable before rendering.
    dictionary: z.object({ url: AppleArtworkUrlSchema }),
  }),
});

const PageSchema = z.object({
  data: z
    .array(
      z.object({
        data: z.object({
          sections: z.array(
            z.object({
              itemKind: z.string().optional(),
              items: z.array(z.unknown()).optional(),
            }),
          ),
        }),
      }),
    )
    .min(1),
});

/** Fills Apple's `{w}x{h}bb.{f}` artwork template. */
function renderArtwork(template: string, size = ARTWORK_SIZE): string {
  return template.replace('{w}', String(size)).replace('{h}', String(size)).replace('{f}', 'jpg');
}

/**
 * Reads a playlist's tracks out of the page's embedded state.
 *
 * An individual item that no longer matches is skipped rather than failing the
 * playlist, but a track section that yields nothing usable is a broken contract,
 * not an empty playlist, so it throws.
 */
export function parsePlaylistPage(html: string, playlistId: string): PlaylistTrack[] {
  const block = SERVER_DATA_BLOCK.exec(html);
  if (!block) {
    throw new PlaylistPageError(
      playlistId,
      'missing-block',
      'playlist page carries no serialized-server-data block',
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(block[1]);
  } catch (err) {
    throw new PlaylistPageError(
      playlistId,
      'json',
      `serialized-server-data invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`,
    );
  }

  const page = PageSchema.safeParse(json);
  if (!page.success) {
    throw new PlaylistPageError(
      playlistId,
      'shape',
      `serialized-server-data shape mismatch: ${page.error.message}`,
    );
  }

  const section = page.data.data[0].data.sections.find(
    (candidate) => candidate.itemKind === TRACK_SECTION_KIND,
  );
  if (!section) {
    throw new PlaylistPageError(
      playlistId,
      'shape',
      `playlist page has no ${TRACK_SECTION_KIND} section`,
    );
  }

  const tracks: PlaylistTrack[] = [];
  for (const raw of section.items ?? []) {
    const item = TrackLockupSchema.safeParse(raw);
    if (!item.success) continue;

    tracks.push({
      rank: tracks.length + 1,
      id: item.data.contentDescriptor.identifiers.storeAdamID,
      name: item.data.title,
      artist: item.data.artistName,
      appleUrl: item.data.contentDescriptor.url,
      artworkUrl: renderArtwork(item.data.artwork.dictionary.url),
    });
  }

  if (tracks.length === 0) {
    throw new PlaylistPageError(
      playlistId,
      'shape',
      `playlist page yielded no usable tracks from ${section.items?.length ?? 0} items`,
    );
  }

  return tracks;
}

export function createPlaylistPageFetcher(
  signal?: AbortSignal,
  options: Pick<FetchPlaylistPageOptions, 'fetch'> = {},
) {
  const throttle = createPlaylistPageThrottle(signal);
  // An outage must not double the page requests for the entire crawl.
  let retriesLeft = 10;
  return async (id: string, url: string) => {
    try {
      return await throttle(() => fetchPlaylistPage(id, url, { ...options, signal }));
    } catch (error) {
      if (
        !(error instanceof PlaylistPageError) ||
        !error.status ||
        ![500, 502, 503, 504].includes(error.status) ||
        retriesLeft === 0
      )
        throw error;
      retriesLeft--;
      return throttle(async () => {
        const deadline = AbortSignal.timeout(5000);
        try {
          return await fetchPlaylistPage(id, url, {
            ...options,
            signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
          });
        } catch (error) {
          signal?.throwIfAborted();
          throw error;
        }
      });
    }
  };
}

export async function fetchPlaylistPage(
  playlistId: string,
  appleUrl: string,
  options: FetchPlaylistPageOptions = {},
): Promise<PlaylistTrack[]> {
  let html: string;
  try {
    const res = await guardedFetch(appleUrl, {
      expectedHost: APPLE_STOREFRONT_HOST,
      signal: options.signal,
      fetchImpl: options.fetch,
    });
    if (!res.ok) {
      throw new PlaylistPageError(
        playlistId,
        'http',
        `playlist page returned ${res.status} ${res.statusText}`,
        res.status,
      );
    }
    html = await res.text();
  } catch (err) {
    if (err instanceof PlaylistPageError) throw err;
    if (err instanceof RefusedTargetError) {
      throw new PlaylistPageError(playlistId, 'refused', err.message);
    }
    throw new PlaylistPageError(
      playlistId,
      'network',
      `playlist page fetch failed: ${err instanceof Error ? err.message : 'network error'}`,
    );
  }

  return parsePlaylistPage(html, playlistId);
}
