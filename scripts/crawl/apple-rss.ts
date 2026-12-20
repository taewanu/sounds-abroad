import { z } from 'zod';

import { SongsTailFileSchema } from '../../src/lib/chart-schema';
import { AppleArtworkUrlSchema, AppleStorefrontUrlSchema } from '../../src/lib/url-schema';

export interface AppleRssTrack {
  rank: number;
  id: string;
  name: string;
  artist: string;
  appleUrl: string;
  artworkUrl: string;
}

export class AppleRssError extends Error {
  constructor(
    public readonly cc: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppleRssError';
  }
}

export interface FetchAppleRssOptions {
  fetch?: typeof fetch;
}

const RssTrackSchema = z.object({
  id: z.string().min(1),
  name: SongsTailFileSchema.shape.tracks.element.shape.name,
  artistName: SongsTailFileSchema.shape.tracks.element.shape.artist,
  url: AppleStorefrontUrlSchema,
  artworkUrl100: AppleArtworkUrlSchema,
});

/**
 * How many songs to ask a storefront for. The feed serves up to a hundred and
 * costs one request whatever the depth, so asking for fewer buys nothing.
 */
export const RSS_DEPTH = 100;

// A bound rather than an equality: a storefront may rank fewer songs than the
// depth asked for, which is a small market rather than a broken feed. More than
// the depth is a contract change and worth failing on.
const RssResponseSchema = z.object({
  feed: z.object({
    country: z.string(),
    results: z.array(RssTrackSchema).min(1).max(RSS_DEPTH),
  }),
});

function rssUrl(cc: string): string {
  return `https://rss.marketingtools.apple.com/api/v2/${cc}/music/most-played/${RSS_DEPTH}/songs.json`;
}

export async function fetchAppleRss(
  cc: string,
  options: FetchAppleRssOptions = {},
): Promise<AppleRssTrack[]> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const url = rssUrl(cc);

  let res: Response;
  try {
    res = await doFetch(url);
  } catch (err) {
    throw new AppleRssError(
      cc,
      `Apple RSS fetch failed: ${err instanceof Error ? err.message : 'network error'}`,
    );
  }

  if (!res.ok) {
    throw new AppleRssError(cc, `Apple RSS returned ${res.status} ${res.statusText}`);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch (err) {
    throw new AppleRssError(
      cc,
      `Apple RSS invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`,
    );
  }

  const parsed = RssResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AppleRssError(cc, `Apple RSS shape mismatch: ${parsed.error.message}`);
  }

  if (
    parsed.data.feed.country.toLowerCase() !== cc ||
    parsed.data.feed.results.some(({ url }) => new URL(url).pathname.split('/')[1] !== cc)
  ) {
    throw new AppleRssError(cc, 'Apple RSS returned a different storefront');
  }

  return parsed.data.feed.results.map((raw, idx) => ({
    rank: idx + 1,
    id: raw.id,
    name: raw.name,
    artist: raw.artistName,
    appleUrl: raw.url,
    artworkUrl: raw.artworkUrl100.replace('/100x100bb.jpg', '/600x600bb.jpg'),
  }));
}
