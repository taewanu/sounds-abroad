import { describe, expect, test, vi } from 'vitest';

import {
  ChartFileSchema,
  EAGER_TRACK_COUNT,
  type ChartFile,
  type Country,
  type SongsTailFile,
  type Track,
} from '../../src/lib/chart-schema';
import { bakeGem } from '../../src/lib/chart-spread';
import {
  COMMENTARY_EXPIRY_MS,
  commentaryKey,
  type CommentaryStore,
} from '../../src/lib/commentary-store';
import { BASE_COUNTRIES, type CountryEntry } from '../../src/lib/countries';
import { EXPANSION_COUNTRIES } from '../../src/lib/expansion-countries';
import { countryGem, selectGem } from '../../src/lib/select-gem';
import { AppleRssError, type AppleRssTrack } from './apple-rss';
import { DATA_CACHE_TARGET_SIZE } from './data-cache-entry';
import { ItunesLookupError, type LookupResult } from './itunes-lookup';
import type { BatchLookup } from './lookup-retry';
import {
  CacheHeadroomError,
  crawlAll,
  crawlCountry,
  PlaylistContractError,
  PostPublishError,
  summarizeValidity,
  throwPostPublishFaults,
  type CrawlAllDeps,
  type CrawlCountryDeps,
} from './run';
import { SpotifyResolveError } from './spotify-resolve';

function sampleRssTracks(): AppleRssTrack[] {
  return [
    {
      rank: 1,
      id: '1',
      name: 'REDRED',
      artist: '코르티스',
      appleUrl: 'https://music.apple.com/kr/album/1',
      artworkUrl: 'https://is1-ssl.mzstatic.com/1/600x600bb.jpg',
    },
    {
      rank: 2,
      id: '2',
      name: "It's Me",
      artist: '아일릿',
      appleUrl: 'https://music.apple.com/kr/album/2',
      artworkUrl: 'https://is1-ssl.mzstatic.com/2/600x600bb.jpg',
    },
    {
      rank: 3,
      id: '3',
      name: 'TICK TOCK',
      artist: 'BLOCKERS',
      appleUrl: 'https://music.apple.com/kr/album/3',
      artworkUrl: 'https://is1-ssl.mzstatic.com/3/600x600bb.jpg',
    },
  ];
}

function previewUrlForId(id: string): string {
  return `https://preview/${id}.m4a`;
}

function resolvedPreviews(ids: readonly string[]): Map<string, LookupResult> {
  return new Map(ids.map((id) => [id, { id, previewUrl: previewUrlForId(id) }]));
}

function makeCrawlCountryDeps(overrides: Partial<CrawlCountryDeps> = {}): CrawlCountryDeps {
  const tracks = sampleRssTracks();
  return {
    cc: 'kr',
    name: 'South Korea',
    fetchRss: vi.fn(async () => tracks),
    lookupTracks: vi.fn<BatchLookup>(async (ids) => resolvedPreviews(ids)),
    ...overrides,
  };
}

test('crawlCountry returns valid=true with all tracks on full success', async () => {
  const deps = makeCrawlCountryDeps();

  const { cc, country } = await crawlCountry(deps);

  expect(cc).toBe(deps.cc);
  expect(country.name).toBe(deps.name);
  expect(country.valid).toBe(true);
  expect(country.tracks).toHaveLength(sampleRssTracks().length);
});

test('crawlCountry falls back to the search URL when Spotify resolution is unconfigured', async () => {
  const [firstRss] = sampleRssTracks();
  const deps = makeCrawlCountryDeps();

  const { country } = await crawlCountry(deps);

  expect(country.tracks[0]).toEqual({
    rank: firstRss.rank,
    name: firstRss.name,
    artist: firstRss.artist,
    appleUrl: firstRss.appleUrl,
    artworkUrl: firstRss.artworkUrl,
    previewUrl: previewUrlForId(firstRss.id),
    spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(
      `${firstRss.name} ${firstRss.artist}`,
    )}`,
  });
});

test('a single expansion market uses search links without Spotify requests', async () => {
  const resolve = vi.fn(async () => 'https://open.spotify.com/track/abc123');
  const { country } = await crawlCountry(
    makeCrawlCountryDeps({
      cc: EXPANSION_COUNTRIES[0].code,
      spotify: { resolve, throttle: async (fn) => fn() },
    }),
  );
  expect(resolve).not.toHaveBeenCalled();
  expect(country.tracks[0].spotifyUrl).toMatch(/^https:\/\/open\.spotify\.com\/search\//);
});

test('crawlCountry stores the resolved track URL when Spotify resolution succeeds', async () => {
  const resolved = 'https://open.spotify.com/track/abc123';
  const deps = makeCrawlCountryDeps({
    spotify: {
      resolve: vi.fn(async () => resolved),
      throttle: async (fn) => fn(),
    },
  });

  const { country } = await crawlCountry(deps);

  expect(country.tracks[0].spotifyUrl).toBe(resolved);
});

test("crawlCountry passes each track's name and artist to the resolver", async () => {
  const [firstRss] = sampleRssTracks();
  const resolve = vi.fn(async () => 'https://open.spotify.com/track/abc123');
  const deps = makeCrawlCountryDeps({
    spotify: { resolve, throttle: async (fn) => fn() },
  });

  await crawlCountry(deps);

  expect(resolve).toHaveBeenCalledWith(firstRss.name, firstRss.artist);
});

test('crawlCountry falls back to the search URL on SpotifyResolveError', async () => {
  const [firstRss] = sampleRssTracks();
  const deps = makeCrawlCountryDeps({
    spotify: {
      resolve: vi.fn(async () => {
        throw new SpotifyResolveError('miss', 'no track');
      }),
      throttle: async (fn) => fn(),
    },
  });

  const { country } = await crawlCountry(deps);

  expect(country.tracks[0].spotifyUrl).toBe(
    `https://open.spotify.com/search/${encodeURIComponent(`${firstRss.name} ${firstRss.artist}`)}`,
  );
});

test('crawlCountry rethrows a non-SpotifyResolveError from the resolver', async () => {
  const errorMessage = 'unexpected resolve error';
  const deps = makeCrawlCountryDeps({
    spotify: {
      resolve: vi.fn(async () => {
        throw new TypeError(errorMessage);
      }),
      throttle: async (fn) => fn(),
    },
  });

  await expect(crawlCountry(deps)).rejects.toThrow(errorMessage);
});

test('crawlCountry routes resolution through the Spotify throttle', async () => {
  let spotifyCount = 0;
  const deps = makeCrawlCountryDeps({
    spotify: {
      resolve: vi.fn(async () => 'https://open.spotify.com/track/abc123'),
      throttle: async (fn) => {
        spotifyCount += 1;
        return fn();
      },
    },
  });

  await crawlCountry(deps);

  expect(spotifyCount).toBe(sampleRssTracks().length);
});

test('crawlCountry inserts a placeholder with previewUrl=null for an id the lookup omits', async () => {
  const failingId = '2';
  const lookupTracks = vi.fn<BatchLookup>(async (ids) =>
    resolvedPreviews(ids.filter((id) => id !== failingId)),
  );
  const deps = makeCrawlCountryDeps({ lookupTracks });
  const allRss = sampleRssTracks();
  const failingRss = allRss.find((t) => t.id === failingId)!;

  const { country } = await crawlCountry(deps);

  expect(country.valid).toBe(true);
  expect(country.tracks).toHaveLength(allRss.length);
  const failingTrack = country.tracks.find((t) => t.rank === failingRss.rank);
  expect(failingTrack?.previewUrl).toBeNull();
  expect(failingTrack?.name).toBe(failingRss.name);
  expect(failingTrack?.artist).toBe(failingRss.artist);
  expect(failingTrack?.appleUrl).toBe(failingRss.appleUrl);
  expect(failingTrack?.artworkUrl).toBe(failingRss.artworkUrl);
});

test('crawlCountry returns valid=false when every lookup fails, keeping the placeholders', async () => {
  const lookupTracks = vi.fn<BatchLookup>(async (ids, cc) => {
    throw new ItunesLookupError(ids, cc, 'http', '503 Service Unavailable');
  });
  const deps = makeCrawlCountryDeps({ lookupTracks });

  const { country } = await crawlCountry(deps);

  expect(country.valid).toBe(false);
  expect(country.tracks).toHaveLength(sampleRssTracks().length);
  expect(country.tracks.every((t) => t.previewUrl === null)).toBe(true);
});

test('crawlCountry returns valid=false with empty tracks when RSS throws AppleRssError', async () => {
  const fetchRss = vi.fn(async () => {
    throw new AppleRssError('kr', '503 Service Unavailable');
  });
  const deps = makeCrawlCountryDeps({ fetchRss });

  const { country } = await crawlCountry(deps);

  expect(country.valid).toBe(false);
  expect(country.tracks).toEqual([]);
  expect(country.name).toBe(deps.name);
});

test('crawlCountry rethrows non-AppleRssError from fetchRss', async () => {
  const errorMessage = 'unexpected rss error';
  const deps = makeCrawlCountryDeps({
    fetchRss: vi.fn(async () => {
      throw new TypeError(errorMessage);
    }),
  });

  const promise = crawlCountry(deps);

  await expect(promise).rejects.toThrow(errorMessage);
});

test('crawlCountry rethrows non-ItunesLookupError from lookupTracks', async () => {
  const errorMessage = 'unexpected lookup error';
  const deps = makeCrawlCountryDeps({
    lookupTracks: vi.fn(async () => {
      throw new TypeError(errorMessage);
    }),
  });

  const promise = crawlCountry(deps);

  await expect(promise).rejects.toThrow(errorMessage);
});

const FROZEN_NOW = new Date('2026-05-15T12:00:00.000Z');
const BLOB_URL = 'https://blob/charts/v1/charts.json';

function deepRssFor(cc: string, count: number): AppleRssTrack[] {
  return Array.from({ length: count }, (_, i) => ({
    rank: i + 1,
    id: `${cc}-${i + 1}`,
    name: `${cc} song ${i + 1}`,
    artist: `${cc} artist`,
    appleUrl: `https://music.apple.com/${cc}/album/${i + 1}`,
    artworkUrl: `https://is1-ssl.mzstatic.com/${cc}/${i + 1}/600x600bb.jpg`,
  }));
}

function fakeRssFor(cc: string): AppleRssTrack[] {
  return [
    {
      rank: 1,
      id: `${cc}-1`,
      name: `${cc} song`,
      artist: `${cc} artist`,
      appleUrl: `https://music.apple.com/${cc}/album/1`,
      artworkUrl: `https://is1-ssl.mzstatic.com/${cc}/1/600x600bb.jpg`,
    },
  ];
}

function countryPreviews(ids: readonly string[], cc: string): Map<string, LookupResult> {
  return new Map(
    ids.map((id) => [
      id,
      {
        id,
        previewUrl: `https://audio-ssl.itunes.apple.com/${cc}/${id}.m4a`,
      },
    ]),
  );
}

function makeCrawlAllDeps(input: {
  countries: readonly CountryEntry[];
  fetchRss?: (cc: string) => Promise<AppleRssTrack[]>;
  lookupTracks?: BatchLookup;
  fetchPrevious?: () => Promise<ChartFile | null>;
  uploadPrevious?: (chartFile: ChartFile) => Promise<unknown>;
  fetchCommentary?: () => Promise<CommentaryStore | null>;
  uploadCharts?: CrawlAllDeps['uploadCharts'];
  uploadSongsTail?: (file: SongsTailFile) => Promise<unknown>;
}): CrawlAllDeps {
  return {
    countries: input.countries,
    fetchRss: input.fetchRss ?? vi.fn(async (cc: string) => fakeRssFor(cc)),
    lookupTracks:
      input.lookupTracks ??
      vi.fn<BatchLookup>(
        async (ids, cc) =>
          new Map(
            ids.map((id) => [
              id,
              {
                id,
                previewUrl: `https://audio-ssl.itunes.apple.com/${cc}/${id}.m4a`,
              },
            ]),
          ),
      ),
    uploadCharts: input.uploadCharts ?? vi.fn(async () => ({ url: BLOB_URL, entrySize: 0 })),
    uploadSongsTail: input.uploadSongsTail ?? vi.fn(async () => {}),
    triggerRevalidate: vi.fn(async () => {}),
    fetchPrevious: input.fetchPrevious,
    uploadPrevious: input.uploadPrevious,
    fetchCommentary: input.fetchCommentary,
    now: () => FROZEN_NOW,
  };
}

function commentaryEntry(lead: string) {
  return {
    lead,
    tag: 'new entry',
    claim: 'why-charting' as const,
    sources: ['https://example.com/a'],
    generatedAt: '2026-05-15T00:00:00.000Z',
  };
}

const KR: CountryEntry = {
  code: 'kr',
  name: 'South Korea',
  region: 'Asia',
  lat: 37.5683,
  lon: 126.9978,
  isoNum: 410,
};
const NG: CountryEntry = {
  code: 'ng',
  name: 'Nigeria',
  region: 'Africa',
  lat: 9.0853,
  lon: 7.5314,
  isoNum: 566,
};

function priorCountry(name: string, trackCount: number): Country {
  return {
    name,
    valid: true,
    tracks: Array.from({ length: trackCount }, (_, i) => ({
      rank: i + 1,
      name: `prior song ${i + 1}`,
      spread: 1,
      artist: `prior artist ${i + 1}`,
      previewUrl: `https://audio-ssl.itunes.apple.com/preview/${i + 1}.m4a`,
      artworkUrl: `https://is1-ssl.mzstatic.com/art/${i + 1}/600x600bb.jpg`,
      appleUrl: `https://music.apple.com/prior/${i + 1}`,
      spotifyUrl: `https://open.spotify.com/search/prior${i + 1}`,
    })),
  };
}

function previousChartFile(countries: ChartFile['countries']): ChartFile {
  return { lastUpdated: '2026-05-14T12:00:00.000Z', countries };
}

function failRssFor(failingCode: string): (cc: string) => Promise<AppleRssTrack[]> {
  return vi.fn(async (cc: string) => {
    if (cc === failingCode) throw new AppleRssError(cc, '500 Internal Server Error');
    return fakeRssFor(cc);
  });
}

test('crawlAll assembles a valid ChartFile, uploads once, and revalidates once', async () => {
  const countries: CountryEntry[] = [
    {
      code: 'kr',
      name: 'South Korea',
      region: 'Asia',
      lat: 37.5683,
      lon: 126.9978,
      isoNum: 410,
    },
    {
      code: 'us',
      name: 'United States',
      region: 'Americas',
      lat: 38.9015,
      lon: -77.0114,
      isoNum: 840,
    },
  ];
  const deps = makeCrawlAllDeps({ countries });
  const expectedCodes = countries.map((c) => c.code);

  const result = await crawlAll(deps);
  const parsed = ChartFileSchema.parse(result.chartFile);

  expect(parsed.lastUpdated).toBe(FROZEN_NOW.toISOString());
  expect(Object.keys(parsed.countries)).toEqual(expectedCodes);
  for (const code of expectedCodes) {
    expect(parsed.countries[code].valid).toBe(true);
    expect(parsed.countries[code].tracks).toHaveLength(fakeRssFor(code).length);
  }
  expect(deps.uploadCharts).toHaveBeenCalledTimes(1);
  expect(deps.uploadCharts).toHaveBeenCalledWith(result.chartFile, []);
  expect(deps.triggerRevalidate).toHaveBeenCalledTimes(1);
  expect(result.carriedCodes).toEqual([]);
});

test("crawlAll publishes whatever succeeded when one country's RSS fails", async () => {
  const failingCode = 'ng';
  const successCode = 'kr';
  const countries: CountryEntry[] = [
    {
      code: successCode,
      name: 'South Korea',
      region: 'Asia',
      lat: 37.5683,
      lon: 126.9978,
      isoNum: 410,
    },
    {
      code: failingCode,
      name: 'Nigeria',
      region: 'Africa',
      lat: 9.0853,
      lon: 7.5314,
      isoNum: 566,
    },
  ];
  const fetchRss = vi.fn(async (cc: string) => {
    if (cc === failingCode) {
      throw new AppleRssError(cc, '503 Service Unavailable');
    }
    return fakeRssFor(cc);
  });
  const deps = makeCrawlAllDeps({ countries, fetchRss });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries[successCode].valid).toBe(true);
  expect(result.chartFile.countries[successCode].tracks).toHaveLength(
    fakeRssFor(successCode).length,
  );
  expect(result.chartFile.countries[failingCode].valid).toBe(false);
  expect(result.chartFile.countries[failingCode].tracks).toEqual([]);
  expect(deps.uploadCharts).toHaveBeenCalledTimes(1);
  expect(deps.triggerRevalidate).toHaveBeenCalledTimes(1);
});

test('crawlAll carries forward the previous entry when a country fails but prior data exists', async () => {
  const priorNg = priorCountry(NG.name, 3);
  const fetchPrevious = vi.fn(async () => previousChartFile({ ng: priorNg }));
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious,
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.ng).toEqual(priorNg);
  expect(result.chartFile.countries.kr.valid).toBe(true);
  expect(result.carriedCodes).toEqual([NG.code]);
});

test("crawlAll carries forward the previous entry when a country's lookups all fail", async () => {
  const priorNg = priorCountry(NG.name, 3);
  const failNgLookups = vi.fn<BatchLookup>(async (ids, cc) => {
    if (cc === NG.code) throw new ItunesLookupError(ids, cc, 'http', '503 Service Unavailable');
    return countryPreviews(ids, cc);
  });
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    lookupTracks: failNgLookups,
    fetchPrevious: vi.fn(async () => previousChartFile({ ng: priorNg })),
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.ng).toEqual(priorNg);
  expect(result.chartFile.countries.kr.valid).toBe(true);
  expect(result.carriedCodes).toEqual([NG.code]);
});

test('crawlAll publishes a zero-playable country as invalid when no prior data exists', async () => {
  const failNgLookups = vi.fn<BatchLookup>(async (ids, cc) => {
    if (cc === NG.code) throw new ItunesLookupError(ids, cc, 'http', '503 Service Unavailable');
    return countryPreviews(ids, cc);
  });
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    lookupTracks: failNgLookups,
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.ng.valid).toBe(false);
  expect(result.chartFile.countries.ng.tracks).toHaveLength(fakeRssFor(NG.code).length);
  expect(result.carriedCodes).toEqual([]);
});

test('a failed publication keeps the previous rank comparison intact', async () => {
  const uploadPrevious = vi.fn(async () => {});
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchPrevious: async () => previousChartFile({ kr: priorCountry(KR.name, 2) }),
    uploadPrevious,
    uploadCharts: async () => {
      throw new Error('release rejected');
    },
  });
  await expect(crawlAll(deps)).rejects.toThrow('release rejected');
  expect(uploadPrevious).not.toHaveBeenCalled();
  expect(deps.triggerRevalidate).not.toHaveBeenCalled();
});

test('a successful publication saves the outgoing chart for rank comparisons', async () => {
  const events: string[] = [];
  const previous = previousChartFile({ kr: priorCountry(KR.name, 2) });
  const uploadPrevious = vi.fn(async () => {
    events.push('snapshot');
  });
  const uploadCharts = vi.fn(async () => {
    events.push('publish');
    return { url: BLOB_URL, entrySize: 0 };
  });
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchPrevious: vi.fn(async () => previous),
    uploadPrevious,
    uploadCharts,
  });

  await crawlAll(deps);

  expect(uploadPrevious).toHaveBeenCalledWith(previous);
  expect(events).toEqual(['publish', 'snapshot']);
});

test('crawlAll skips the snapshot when no previous payload exists', async () => {
  const uploadPrevious = vi.fn(async () => {});
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchPrevious: vi.fn(async () => null),
    uploadPrevious,
  });

  await crawlAll(deps);

  expect(uploadPrevious).not.toHaveBeenCalled();
  expect(deps.uploadCharts).toHaveBeenCalledTimes(1);
});

test('crawlAll keeps a failed country invalid when fetchPrevious returns null', async () => {
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious: vi.fn(async () => null),
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.ng.valid).toBe(false);
  expect(result.chartFile.countries.ng.tracks).toEqual([]);
});

test('crawlAll keeps a failed country invalid when the previous payload lacks it', async () => {
  const fetchPrevious = vi.fn(async () => previousChartFile({ kr: priorCountry(KR.name, 2) }));
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious,
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.ng.valid).toBe(false);
  expect(result.chartFile.countries.ng.tracks).toEqual([]);
});

test('crawlAll does not carry forward a previous entry that was itself empty', async () => {
  const emptyPriorNg: Country = { name: NG.name, valid: false, tracks: [] };
  const fetchPrevious = vi.fn(async () => previousChartFile({ ng: emptyPriorNg }));
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious,
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.ng.valid).toBe(false);
  expect(result.chartFile.countries.ng.tracks).toEqual([]);
});

test('summarizeValidity reports total, valid count, and the invalid codes', async () => {
  const chartFile = previousChartFile({
    kr: priorCountry('South Korea', 2),
    ng: { name: 'Nigeria', valid: false, tracks: [] },
    us: priorCountry('United States', 1),
  });

  const summary = summarizeValidity(chartFile);

  expect(summary).toEqual({ total: 3, validCount: 2, invalidCodes: ['ng'] });
});

test('crawlAll bakes spread as the count of countries whose chart contains a matching track', async () => {
  const US: CountryEntry = {
    code: 'us',
    name: 'United States',
    region: 'Americas',
    lat: 38.9015,
    lon: -77.0114,
    isoNum: 840,
  };
  const sharedTrack = (cc: string): AppleRssTrack => ({
    rank: 1,
    id: `${cc}-shared`,
    name: 'Shared Song',
    artist: 'Shared Artist',
    appleUrl: `https://music.apple.com/${cc}/album/1?i=999999`,
    artworkUrl: `https://is1-ssl.mzstatic.com/${cc}/1/600x600bb.jpg`,
  });
  const onlyKrTrack: AppleRssTrack = {
    rank: 2,
    id: 'kr-only',
    name: 'KR Only Song',
    artist: 'KR Only Artist',
    appleUrl: 'https://music.apple.com/kr/album/2?i=111111',
    artworkUrl: 'https://is1-ssl.mzstatic.com/kr/2/600x600bb.jpg',
  };
  const fetchRss = vi.fn(async (cc: string) =>
    cc === 'kr' ? [sharedTrack(cc), onlyKrTrack] : [sharedTrack(cc)],
  );
  const deps = makeCrawlAllDeps({ countries: [KR, NG, US], fetchRss });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.kr.tracks[0].spread).toBe(3);
  expect(result.chartFile.countries.ng.tracks[0].spread).toBe(3);
  expect(result.chartFile.countries.us.tracks[0].spread).toBe(3);
  expect(result.chartFile.countries.kr.tracks[1].spread).toBe(1);
});

test('crawlAll bakes a matching blurb and leaves the field off tracks without one', async () => {
  const krEntry = commentaryEntry('KR blurb.');
  const store: CommentaryStore = {
    [commentaryKey('en', 'kr artist', 'kr song')]: krEntry,
  };
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchCommentary: vi.fn(async () => store),
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.kr.tracks[0].commentary).toEqual(krEntry);
  expect(result.chartFile.countries.ng.tracks[0]).not.toHaveProperty('commentary');
});

test('crawlAll bakes no why-charting card once it has reached its expiry, and keeps it in the store', async () => {
  const fresh = {
    ...commentaryEntry('Fresh blurb.'),
    generatedAt: new Date(FROZEN_NOW.getTime() - COMMENTARY_EXPIRY_MS + 1).toISOString(),
  };
  const expired = {
    ...commentaryEntry('Expired blurb.'),
    generatedAt: new Date(FROZEN_NOW.getTime() - COMMENTARY_EXPIRY_MS).toISOString(),
  };
  const store: CommentaryStore = {
    [commentaryKey('en', 'kr artist', 'kr song')]: fresh,
    [commentaryKey('en', 'ng artist', 'ng song')]: expired,
  };
  const before = structuredClone(store);
  const deps = makeCrawlAllDeps({ countries: [KR, NG], fetchCommentary: vi.fn(async () => store) });

  const result = await crawlAll(deps);

  expect(result.bakedCommentaryRows).toBe(1);
  expect(result.chartFile.countries.kr.tracks[0].commentary).toEqual(fresh);
  expect(result.chartFile.countries.ng.tracks[0]).not.toHaveProperty('commentary');
  expect(store).toEqual(before);
});

test('crawlAll bakes no what-it-is card, however fresh', async () => {
  const store: CommentaryStore = {
    [commentaryKey('en', 'kr artist', 'kr song')]: {
      ...commentaryEntry('About the song.'),
      claim: 'what-it-is',
    },
  };
  const deps = makeCrawlAllDeps({ countries: [KR], fetchCommentary: vi.fn(async () => store) });

  const result = await crawlAll(deps);

  expect(result.bakedCommentaryRows).toBe(0);
  expect(result.chartFile.countries.kr.tracks[0]).not.toHaveProperty('commentary');
});

test('crawlAll leaves commentary unset when no commentary source is wired', async () => {
  const deps = makeCrawlAllDeps({ countries: [KR] });

  const result = await crawlAll(deps);

  expect(result.bakedCommentaryRows).toBeNull();
  expect(result.chartFile.countries.kr.tracks[0].commentary).toBeUndefined();
});

test('crawlAll skips the bake and still publishes when commentary yields null', async () => {
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchCommentary: vi.fn(async () => null),
  });

  const result = await crawlAll(deps);

  expect(result.bakedCommentaryRows).toBeNull();
  expect(result.chartFile.countries.kr.tracks[0].commentary).toBeUndefined();
  expect(deps.uploadCharts).toHaveBeenCalledTimes(1);
});

test('crawlAll clears a stale blurb carried forward from a failed country', async () => {
  const stalePriorNg: Country = {
    name: NG.name,
    valid: true,
    tracks: [
      {
        rank: 1,
        name: 'ng song',
        artist: 'ng artist',
        previewUrl: null,
        artworkUrl: 'https://is1-ssl.mzstatic.com/art/1/600x600bb.jpg',
        appleUrl: 'https://music.apple.com/prior/1',
        spotifyUrl: 'https://open.spotify.com/search/prior1',
        commentary: commentaryEntry('stale blurb.'),
      },
    ],
  };
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious: vi.fn(async () => previousChartFile({ ng: stalePriorNg })),
    fetchCommentary: vi.fn(async () => ({})),
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.ng.tracks[0]).not.toHaveProperty('commentary');
});

test('crawlAll publishes and revalidates, then reports a fault, when the chart file passes its headroom target', async () => {
  const deps = makeCrawlAllDeps({
    countries: [KR],
    uploadCharts: vi.fn(async () => ({ url: BLOB_URL, entrySize: DATA_CACHE_TARGET_SIZE + 1 })),
  });

  const result = await crawlAll(deps);

  expect(result.postPublishFaults).toEqual([expect.any(CacheHeadroomError)]);
  expect(deps.uploadCharts).toHaveBeenCalledTimes(1);
  expect(deps.triggerRevalidate).toHaveBeenCalledTimes(1);
});

test('crawlAll succeeds when the chart file sits at its headroom target', async () => {
  const deps = makeCrawlAllDeps({
    countries: [KR],
    uploadCharts: vi.fn(async () => ({ url: BLOB_URL, entrySize: DATA_CACHE_TARGET_SIZE })),
  });

  const result = await crawlAll(deps);

  expect(result.postPublishFaults).toEqual([]);
});

describe('throwPostPublishFaults', () => {
  test('returns when the run found none', () => {
    expect(() => throwPostPublishFaults([])).not.toThrow();
  });

  test('rethrows a single fault as it is', () => {
    const fault = new CacheHeadroomError(DATA_CACHE_TARGET_SIZE + 1);

    expect(() => throwPostPublishFaults([fault])).toThrow(fault);
  });

  test('throws one post-publish fault naming every fault the run found', () => {
    const faults = [
      new PlaylistContractError(10, 9),
      new CacheHeadroomError(DATA_CACHE_TARGET_SIZE + 1),
    ];

    const thrown = (() => {
      try {
        throwPostPublishFaults(faults);
      } catch (err) {
        return err;
      }
    })();

    expect(thrown).toBeInstanceOf(PostPublishError);
    for (const fault of faults) expect((thrown as Error).message).toContain(fault.message);
  });
});

test('crawlCountry reports how many ids it asked about against how many resolved', async () => {
  const deps = makeCrawlCountryDeps();

  const { lookups } = await crawlCountry(deps);

  expect(lookups).toEqual({
    requested: sampleRssTracks().length,
    resolved: sampleRssTracks().length,
  });
});

test('crawlCountry counts an id the lookup omitted as requested but unresolved', async () => {
  const missing = '2';
  const deps = makeCrawlCountryDeps({
    lookupTracks: vi.fn<BatchLookup>(async (ids) =>
      resolvedPreviews(ids.filter((id) => id !== missing)),
    ),
  });

  const { lookups } = await crawlCountry(deps);

  expect(lookups.resolved).toBe(lookups.requested - 1);
});

test('crawlCountry reports no lookups when the RSS fetch failed', async () => {
  const deps = makeCrawlCountryDeps({
    fetchRss: vi.fn(async (cc: string) => {
      throw new AppleRssError(cc, '503 Service Unavailable');
    }),
  });

  const { lookups } = await crawlCountry(deps);

  expect(lookups).toEqual({ requested: 0, resolved: 0 });
});

test('crawlAll sums the lookup tally across countries', async () => {
  const deps = makeCrawlAllDeps({ countries: [KR, NG] });

  const result = await crawlAll(deps);

  expect(result.lookups).toEqual({ requested: 2, resolved: 2 });
});

test('keeps the eager rows in the payload and publishes the rest separately', async () => {
  const uploadSongsTail = vi.fn(async (_file: SongsTailFile) => {});
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchRss: vi.fn(async (cc: string) => deepRssFor(cc, 40)),
    uploadSongsTail,
  });

  const result = await crawlAll(deps);

  const payload = result.chartFile.countries[KR.code].tracks;
  expect(payload).toHaveLength(EAGER_TRACK_COUNT);
  expect(payload.at(-1)?.rank).toBe(EAGER_TRACK_COUNT);

  expect(uploadSongsTail).toHaveBeenCalledTimes(1);
  const tail = uploadSongsTail.mock.calls[0][0];
  expect(tail.code).toBe(KR.code);
  expect(tail.tracks).toHaveLength(15);
  expect(tail.tracks[0].rank).toBe(EAGER_TRACK_COUNT + 1);
  expect(tail.tracks.at(-1)?.rank).toBe(40);
});

test('publishes an empty tail for a country that ranks no deeper than the payload', async () => {
  const uploadSongsTail = vi.fn(async (_file: SongsTailFile) => {});
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchRss: vi.fn(async (cc: string) => deepRssFor(cc, EAGER_TRACK_COUNT)),
    uploadSongsTail,
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries[KR.code].tracks).toHaveLength(EAGER_TRACK_COUNT);
  expect(uploadSongsTail).toHaveBeenCalledTimes(1);
  expect(uploadSongsTail.mock.calls[0][0].tracks).toEqual([]);
});

test('writes no tail for a country carried forward from an earlier run', async () => {
  const uploadSongsTail = vi.fn(async (_file: SongsTailFile) => {});
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious: vi.fn(async () => previousChartFile({ ng: priorCountry(NG.name, 3) })),
    uploadSongsTail,
  });

  const result = await crawlAll(deps);

  expect(result.carriedCodes).toEqual([NG.code]);
  expect(uploadSongsTail.mock.calls.map((call) => call[0].code)).toEqual([KR.code]);
});

test('publishes an empty tail for a chart that no longer ranks past the payload', async () => {
  const uploadSongsTail = vi.fn(async (_file: SongsTailFile) => {});
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchRss: vi.fn(async (cc: string) => deepRssFor(cc, EAGER_TRACK_COUNT - 5)),
    uploadSongsTail,
  });

  await crawlAll(deps);

  expect(uploadSongsTail.mock.calls[0][0].tracks).toEqual([]);
});

test('counts spread across the whole chart, not only the eager rows', async () => {
  const shared = 'shared song';
  const rssWithSharedDeepTrack = (cc: string): AppleRssTrack[] => {
    const tracks = deepRssFor(cc, 30);
    tracks[29] = {
      ...tracks[29],
      id: 'shared-id',
      name: shared,
      artist: 'shared artist',
      appleUrl: 'https://music.apple.com/xx/album/shared?i=999',
    };
    return tracks;
  };
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: vi.fn(async (cc: string) => rssWithSharedDeepTrack(cc)),
    uploadSongsTail: vi.fn(async (_file: SongsTailFile) => {}),
  });

  await crawlAll(deps);
  const tail = vi.mocked(deps.uploadSongsTail).mock.calls[0][0].tracks;

  expect(tail.at(-1)?.name).toBe(shared);
  expect(tail.at(-1)?.spread).toBe(2);
});

function rssSharingTheEagerRows(cc: string): AppleRssTrack[] {
  return deepRssFor(cc, EAGER_TRACK_COUNT + 5).map((track) =>
    track.rank <= EAGER_TRACK_COUNT
      ? { ...track, name: `shared song ${track.rank}`, artist: 'shared artist' }
      : track,
  );
}

test('picks the gem from the whole chart and carries it beside the eager rows', async () => {
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: vi.fn(async (cc: string) => rssSharingTheEagerRows(cc)),
  });

  const result = await crawlAll(deps);

  const country = result.chartFile.countries[KR.code];
  expect(country.tracks.every((track) => track.spread === 2)).toBe(true);
  expect(country.localGem?.rank).toBe(EAGER_TRACK_COUNT + 1);
  expect(country.localGem?.spread).toBe(1);
  expect(() => ChartFileSchema.parse(result.chartFile)).not.toThrow();
});

test('writes no gem copy when the eager rows hold the gem', async () => {
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: vi.fn(async (cc: string) => deepRssFor(cc, EAGER_TRACK_COUNT + 5)),
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries[KR.code].localGem).toBeUndefined();
});

test('counts each row with commentary, including shared tracks and Local Gems past the eager rows', async () => {
  const entry = commentaryEntry('Gem blurb.');
  const gemRank = EAGER_TRACK_COUNT + 1;
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: vi.fn(async (cc: string) => rssSharingTheEagerRows(cc)),
    fetchCommentary: vi.fn(async () => ({
      [commentaryKey('en', 'kr artist', `kr song ${gemRank}`)]: entry,
      [commentaryKey('en', 'shared artist', 'shared song 1')]: commentaryEntry('Shared blurb.'),
    })),
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries[KR.code].localGem?.commentary).toEqual(entry);
  expect(result.bakedCommentaryRows).toBe(3);
});

function priorSharingKrRow(): Country {
  const prior = priorCountry(NG.name, 1);
  return {
    ...prior,
    tracks: [{ ...prior.tracks[0], name: `${KR.code} song`, artist: `${KR.code} artist` }],
  };
}

test('a failed store read expires a carried card but keeps a fresh Local Gem card', async () => {
  const prior = priorSharingKrRow();
  const fresh = commentaryEntry('Fresh card.');
  prior.tracks[0].commentary = {
    ...commentaryEntry('Expired card.'),
    generatedAt: new Date(FROZEN_NOW.getTime() - COMMENTARY_EXPIRY_MS).toISOString(),
  };
  prior.localGem = {
    ...prior.tracks[0],
    name: 'Deep track',
    rank: EAGER_TRACK_COUNT + 1,
    spread: 1,
    commentary: fresh,
  };
  const previous = previousChartFile({ ng: prior });
  const snapshot = structuredClone(previous);
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious: vi.fn(async () => previous),
    uploadPrevious: vi.fn(async () => {}),
    fetchCommentary: vi.fn(async () => null),
  });

  const result = await crawlAll(deps);

  const carried = result.chartFile.countries[NG.code];
  expect(carried.tracks[0]).not.toHaveProperty('commentary');
  expect(carried.localGem?.commentary).toEqual(fresh);
  expect(result.bakedCommentaryRows).toBeNull();
  expect(deps.uploadPrevious).toHaveBeenCalledWith(snapshot);
});

test('without a store, a carried chart keeps a fresh card but drops a what-it-is Local Gem card', async () => {
  const prior = priorSharingKrRow();
  const fresh = commentaryEntry('Fresh card.');
  prior.tracks[0].commentary = fresh;
  prior.localGem = {
    ...prior.tracks[0],
    name: 'Deep track',
    rank: EAGER_TRACK_COUNT + 1,
    spread: 1,
    commentary: { ...commentaryEntry('Stable fact.'), claim: 'what-it-is' },
  };
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious: vi.fn(async () => previousChartFile({ ng: prior })),
  });

  const result = await crawlAll(deps);

  const carried = result.chartFile.countries[NG.code];
  expect(carried.tracks[0].commentary).toEqual(fresh);
  expect(carried.localGem?.rank).toBe(EAGER_TRACK_COUNT + 1);
  expect(carried.localGem).not.toHaveProperty('commentary');
});

test('a country carried forward keeps the gem its own run picked', async () => {
  const prior = priorSharingKrRow();
  const priorGem = { ...prior.tracks[0], rank: EAGER_TRACK_COUNT + 10, spread: 1 };
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious: vi.fn(async () => previousChartFile({ ng: { ...prior, localGem: priorGem } })),
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries[NG.code].localGem).toEqual(priorGem);
});

test("a carried-forward gem gives way to an eager row this run's charts leave to it alone", async () => {
  const prior = priorCountry(NG.name, 1);
  const priorGem = { ...prior.tracks[0], rank: EAGER_TRACK_COUNT + 10, spread: 1 };
  const previous = previousChartFile({ ng: { ...prior, localGem: priorGem } });
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    fetchRss: failRssFor(NG.code),
    fetchPrevious: vi.fn(async () => previous),
  });

  const result = await crawlAll(deps);

  const country = result.chartFile.countries[NG.code];
  expect(country.localGem).toBeUndefined();
  expect(countryGem(country)?.gem.rank).toBe(1);
  expect(previous.countries[NG.code].localGem).toEqual(priorGem);
});

describe('countryGem over a payload the crawl baked and split', () => {
  function generator(seed: number) {
    let state = seed;
    return (below: number) => {
      state = (state * 1103515245 + 12345) % 2 ** 31;
      return state % below;
    };
  }

  function chartRow(rank: number, spread: number | undefined): Track {
    return {
      rank,
      name: `Track ${rank}`,
      artist: `Artist ${rank}`,
      previewUrl: null,
      artworkUrl: 'https://example.com/art.jpg',
      appleUrl: `https://music.apple.com/x/${rank}`,
      spotifyUrl: 'https://open.spotify.com/search/x',
      spread,
    };
  }

  function bakeAndSplit(chart: Track[]): Country {
    const countries = { cc: { name: 'Chart under test', valid: true, tracks: chart } };
    bakeGem(countries, []);
    return { ...countries.cc, tracks: chart.slice(0, EAGER_TRACK_COUNT) };
  }

  test('always reads the gem a pick over the whole chart makes', () => {
    const next = generator(373);
    for (let run = 0; run < 2000; run++) {
      const length = 1 + next(100);
      // Higher spreads near the top exercise charts whose only exclusive tracks are in the tail.
      const chart = Array.from({ length }, (_, i) => {
        const widest = i < EAGER_TRACK_COUNT ? 40 : 6;
        return chartRow(i + 1, next(10) === 0 ? undefined : 1 + next(widest));
      });

      expect(countryGem(bakeAndSplit(chart))).toEqual(selectGem(chart));
    }
  });
});

test('publishes no charts when a songs tail fails to upload', async () => {
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchRss: vi.fn(async (cc: string) => deepRssFor(cc, 40)),
    uploadSongsTail: vi.fn(async () => {
      throw new Error('tail write failed');
    }),
  });

  await expect(crawlAll(deps)).rejects.toThrow('tail write failed');
  expect(deps.uploadCharts).not.toHaveBeenCalled();
});

test('publishes all configured song markets, including unavailable ones', async () => {
  const [base] = BASE_COUNTRIES;
  const [ready, unplayable, missing] = EXPANSION_COUNTRIES;
  const deps = makeCrawlAllDeps({
    countries: [base, ready, unplayable, missing],
    fetchRss: failRssFor(missing.code),
    lookupTracks: vi.fn<BatchLookup>(async (ids, cc) =>
      cc === unplayable.code ? new Map() : countryPreviews(ids, cc),
    ),
  });
  const result = await crawlAll(deps);
  expect(Object.keys(result.chartFile.countries)).toEqual([
    base.code,
    ready.code,
    unplayable.code,
    missing.code,
  ]);
  expect(vi.mocked(deps.uploadSongsTail).mock.calls.map(([file]) => file.code)).toEqual([
    base.code,
    ready.code,
  ]);
  expect(result.chartFile.countries[ready.code].valid).toBe(true);
  expect(result.chartFile.countries[unplayable.code].valid).toBe(false);
  expect(result.chartFile.countries[missing.code].valid).toBe(false);
});

test('a cancellation during a tail upload stops subsequent writes', async () => {
  const controller = new AbortController();
  const deps = makeCrawlAllDeps({
    countries: [KR, NG],
    uploadSongsTail: vi.fn(async () => controller.abort()),
  });
  await expect(crawlAll({ ...deps, signal: controller.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(deps.uploadSongsTail).toHaveBeenCalledOnce();
  expect(deps.uploadCharts).not.toHaveBeenCalled();
});

test('cancellation after publication still revalidates the chart', async () => {
  const controller = new AbortController();
  const deps = makeCrawlAllDeps({
    countries: [KR],
    fetchPrevious: async () => previousChartFile({ kr: priorCountry(KR.name, 1) }),
    uploadPrevious: async () => controller.abort(),
  });
  await crawlAll({ ...deps, signal: controller.signal });
  expect(deps.uploadCharts).toHaveBeenCalledOnce();
  expect(deps.triggerRevalidate).toHaveBeenCalledOnce();
});

test.each([1, 2])(
  'retained deep rows count toward spread and only changed counts trigger a write (prior spread %i)',
  async (spread) => {
    const [daily] = EXPANSION_COUNTRIES;
    const previous = previousChartFile({
      [daily.code]: priorCountry(daily.name, EAGER_TRACK_COUNT),
    });
    const row = { ...priorSharingKrRow().tracks[0], rank: EAGER_TRACK_COUNT + 1, spread };
    const tail = { code: daily.code, lastUpdated: previous.lastUpdated, tracks: [row] };
    const deps = makeCrawlAllDeps({ countries: [KR, daily], fetchPrevious: async () => previous });
    const result = await crawlAll({ ...deps, readRetainedTail: async () => tail });
    expect(deps.fetchRss).toHaveBeenCalledExactlyOnceWith(KR.code);
    expect(result.carriedCodes).toEqual([]);
    expect(result.chartFile.countries[KR.code].tracks[0].spread).toBe(2);
    expect(result.chartFile.countries[daily.code].tracks).toHaveLength(EAGER_TRACK_COUNT);
    expect(previous.countries[daily.code].tracks).toHaveLength(EAGER_TRACK_COUNT);
    expect(row.spread).toBe(spread);
    expect(deps.uploadSongsTail).toHaveBeenCalledWith(
      { ...tail, tracks: [{ ...row, spread: 2 }] },
      spread === 2,
    );
  },
);

test('a missing previous chart or tail forces a fresh song request', async () => {
  const [missing, incomplete] = EXPANSION_COUNTRIES;
  const previous = previousChartFile({
    [incomplete.code]: priorCountry(incomplete.name, EAGER_TRACK_COUNT),
  });
  const deps = makeCrawlAllDeps({
    countries: [missing, incomplete],
    fetchPrevious: async () => previous,
  });
  const readRetainedTail = vi.fn(async () => null);
  await crawlAll({ ...deps, readRetainedTail });
  expect(readRetainedTail).toHaveBeenCalledExactlyOnceWith(incomplete.code);
  expect(deps.fetchRss).toHaveBeenCalledTimes(2);
});
