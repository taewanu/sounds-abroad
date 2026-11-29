import { expect, test, vi } from 'vitest';

import type { ChartFile, Country, Playlist, PlaylistFile } from '../../src/lib/chart-schema';
import type { CountryEntry } from '../../src/lib/countries';
import { ApplePlaylistsError, type ApplePlaylist } from './apple-playlists';
import type { AppleRssTrack } from './apple-rss';
import type { LookupResult } from './itunes-lookup';
import type { BatchLookup } from './lookup-retry';
import { PlaylistPageError, type PlaylistTrack } from './playlist-page';
import {
  crawlAll,
  PlaylistContractError,
  resolvePlaylistAxis,
  type CrawlAllDeps,
  type PlaylistAttempt,
  type PlaylistAxisWiring,
} from './run';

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

function applePlaylist(id: string): ApplePlaylist {
  return {
    id,
    name: `${id} name`,
    appleUrl: `https://music.apple.com/x/playlist/${id}`,
    artworkUrl: `https://art/${id}/600x600bb.jpg`,
  };
}

function playlistMeta(id: string): Playlist {
  return {
    id,
    name: `${id} name`,
    appleUrl: `https://music.apple.com/kr/playlist/${id}`,
    artworkUrl: `https://art/${id}/600x600bb.jpg`,
    genres: [],
    trackCount: 2,
  };
}

/** An attempt where `ok` ids parsed and `failed` ids did not, in that order. */
function attempt(ok: string[], failed: string[] = []): PlaylistAttempt {
  const selected = [...ok, ...failed].map(applePlaylist);
  return {
    selected,
    result: {
      byId: new Map(ok.map((id) => [id, playlistMeta(id)])),
      files: [],
      failedIds: failed,
      pagesAttempted: selected.length,
      lookups: { requested: 0, resolved: 0 },
    },
  };
}

function priorCountry(overrides: Partial<Country> = {}): Country {
  return { name: 'South Korea', valid: true, tracks: [], ...overrides };
}

test("publishes this run's playlists when every page parsed", () => {
  const outcome = resolvePlaylistAxis('kr', attempt(['pl.a', 'pl.b']), undefined);

  expect(outcome.playlists?.map((p) => p.id)).toEqual(['pl.a', 'pl.b']);
  expect(outcome.playlistsValid).toBe(true);
  expect(outcome.carriedIds).toEqual([]);
});

test('carries only the playlist whose page failed, keeping the rest fresh', () => {
  const stale = playlistMeta('pl.b');

  const outcome = resolvePlaylistAxis(
    'kr',
    attempt(['pl.a'], ['pl.b']),
    priorCountry({ playlists: [stale], playlistsValid: true }),
  );

  expect(outcome.playlists?.map((p) => p.id)).toEqual(['pl.a', 'pl.b']);
  expect(outcome.carriedIds).toEqual(['pl.b']);
});

test('keeps a carried playlist in the position selection gave it', () => {
  const first = applePlaylist('pl.first');
  const second = applePlaylist('pl.second');
  const stale = playlistMeta('pl.first');

  const outcome = resolvePlaylistAxis(
    'kr',
    {
      selected: [first, second],
      result: {
        byId: new Map([['pl.second', playlistMeta('pl.second')]]),
        files: [],
        failedIds: ['pl.first'],
        pagesAttempted: 2,
        lookups: { requested: 0, resolved: 0 },
      },
    },
    priorCountry({ playlists: [stale], playlistsValid: true }),
  );

  expect(outcome.playlists?.map((p) => p.id)).toEqual(['pl.first', 'pl.second']);
});

test('drops a failed playlist the previous payload never carried', () => {
  const outcome = resolvePlaylistAxis(
    'kr',
    attempt(['pl.a'], ['pl.b']),
    priorCountry({ playlists: [], playlistsValid: true }),
  );

  expect(outcome.playlists?.map((p) => p.id)).toEqual(['pl.a']);
  expect(outcome.carriedIds).toEqual([]);
});

test('carries the whole previous set when the feed itself failed', () => {
  const stale = [playlistMeta('pl.a'), playlistMeta('pl.b')];

  const outcome = resolvePlaylistAxis(
    'kr',
    null,
    priorCountry({ playlists: stale, playlistsValid: true }),
  );

  expect(outcome.playlists).toEqual(stale);
  expect(outcome.carriedIds).toEqual(['pl.a', 'pl.b']);
});

test('publishes nothing when the feed failed with no prior data', () => {
  const outcome = resolvePlaylistAxis('kr', null, priorCountry());

  expect(outcome).toEqual({ playlistsValid: false, carriedIds: [] });
});

test('does not carry from an entry the previous run published as failed', () => {
  const outcome = resolvePlaylistAxis(
    'kr',
    attempt([], ['pl.b']),
    priorCountry({ playlists: [playlistMeta('pl.b')], playlistsValid: false }),
  );

  expect(outcome).toEqual({ playlistsValid: false, carriedIds: [] });
});

test('reports the axis invalid when nothing fresh or carried survives', () => {
  const outcome = resolvePlaylistAxis('kr', attempt([], ['pl.a']), undefined);

  expect(outcome.playlistsValid).toBe(false);
});

function rssFor(cc: string): AppleRssTrack[] {
  return [
    {
      rank: 1,
      id: `${cc}-1`,
      name: `${cc} song`,
      artist: `${cc} artist`,
      appleUrl: `https://music.apple.com/${cc}/album/1`,
      artworkUrl: `https://art/${cc}/1/600x600bb.jpg`,
    },
  ];
}

function scrapedTrack(id: string, rank: number): PlaylistTrack {
  return {
    rank,
    id,
    name: `track ${id}`,
    artist: 'artist',
    appleUrl: `https://music.apple.com/x/album/y?i=${id}`,
    artworkUrl: `https://art/${id}/600x600bb.jpg`,
  };
}

function scrapedTracks(): PlaylistTrack[] {
  return [scrapedTrack('t1', 1)];
}

interface UploadedPlaylistFile {
  countryCode: string;
  file: PlaylistFile;
}

interface AxisHarness {
  deps: CrawlAllDeps;
  uploaded: UploadedPlaylistFile[];
}

function makeDeps(input: {
  feedsByCc: Record<string, ApplePlaylist[]>;
  fetchPlaylistPage?: PlaylistAxisWiring['fetchPlaylistPage'];
  fetchPrevious?: () => Promise<ChartFile | null>;
  countries?: readonly CountryEntry[];
}): AxisHarness {
  const uploaded: UploadedPlaylistFile[] = [];
  const lookupTracks = vi.fn<BatchLookup>(async (ids, cc) => {
    const resolved = new Map<string, LookupResult>();
    for (const id of ids) {
      resolved.set(id, {
        id,
        previewUrl: `https://preview/${cc}/${id}.m4a`,
        genre: 'K-Pop',
      });
    }
    return resolved;
  });

  return {
    uploaded,
    deps: {
      countries: input.countries ?? [KR, NG],
      fetchRss: vi.fn(async (cc: string) => rssFor(cc)),
      lookupTracks,
      uploadCharts: vi.fn(async () => ({ url: 'https://blob/charts.json', entrySize: 0 })),
      uploadSongsTail: vi.fn(async () => {}),
      triggerRevalidate: vi.fn(async () => {}),
      fetchPrevious: input.fetchPrevious,
      now: () => new Date('2026-07-20T00:00:00.000Z'),
      playlistAxis: {
        // The real fetcher validates `results` as non-empty, so a country with
        // no feed throws rather than returning nothing.
        fetchPlaylists: vi.fn(async (cc: string) => {
          const feed = input.feedsByCc[cc];
          if (!feed) throw new ApplePlaylistsError(cc, 'no feed');
          return feed;
        }),
        fetchPlaylistPage: input.fetchPlaylistPage ?? vi.fn(async () => scrapedTracks()),
        uploadPlaylistFile: vi.fn(async (countryCode: string, file: PlaylistFile) => {
          uploaded.push({ countryCode, file });
        }),
      },
    },
  };
}

test('attaches playlist metadata to each country', async () => {
  const { deps } = makeDeps({
    feedsByCc: { kr: [applePlaylist('pl.kr')], ng: [applePlaylist('pl.ng')] },
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.kr.playlists?.map((p) => p.id)).toEqual(['pl.kr']);
  expect(result.chartFile.countries.kr.playlistsValid).toBe(true);
});

test('publishes a track file for every surviving playlist', async () => {
  const { deps, uploaded } = makeDeps({
    feedsByCc: { kr: [applePlaylist('pl.kr')], ng: [applePlaylist('pl.ng')] },
  });

  await crawlAll(deps);

  expect(uploaded.map(({ countryCode, file }) => `${countryCode}/${file.id}`).sort()).toEqual([
    'kr/pl.kr',
    'ng/pl.ng',
  ]);
});

test('drops a playlist every storefront carries', async () => {
  const shared = applePlaylist('pl.global');
  const { deps } = makeDeps({
    feedsByCc: { kr: [shared, applePlaylist('pl.kr')], ng: [shared] },
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.kr.playlists?.map((p) => p.id)).toEqual(['pl.kr']);
});

test("bakes each published playlist's storefront count", async () => {
  const { deps } = makeDeps({
    feedsByCc: { kr: [applePlaylist('pl.kr')], ng: [applePlaylist('pl.ng')] },
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.kr.playlists?.[0].spread).toBe(1);
});

test('reports the countries whose playlist axis was carried', async () => {
  const stale = playlistMeta('pl.stale');
  const previous: ChartFile = {
    lastUpdated: '2026-07-19T00:00:00.000Z',
    countries: {
      kr: {
        name: KR.name,
        valid: true,
        tracks: [],
        playlists: [stale],
        playlistsValid: true,
      },
    },
  };
  const { deps } = makeDeps({
    feedsByCc: { ng: [applePlaylist('pl.ng')] },
    fetchPrevious: vi.fn(async () => previous),
  });

  const result = await crawlAll(deps);

  expect(result.carriedPlaylistCodes).toEqual(['kr']);
  expect(result.chartFile.countries.kr.playlists).toEqual([stale]);
  expect(result.chartFile.countries.kr.playlistsValid).toBe(true);
});

test('leaves the songs axis untouched when the playlist axis fails', async () => {
  const { deps } = makeDeps({ feedsByCc: {} });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.kr.valid).toBe(true);
  expect(result.chartFile.countries.kr.tracks).toHaveLength(1);
  expect(result.carriedCodes).toEqual([]);
});

test('publishes the song tails after the playlist crawl and before commentary and the payload', async () => {
  const feedsByCc = {
    kr: [applePlaylist('pl.a')],
    ng: [applePlaylist('pl.b')],
  };
  const { deps } = makeDeps({ feedsByCc });
  const fetchCommentary = vi.fn(async () => null);

  await crawlAll({ ...deps, fetchCommentary });

  const pages = vi.mocked(deps.playlistAxis!.fetchPlaylistPage).mock.invocationCallOrder;
  const tails = vi.mocked(deps.uploadSongsTail).mock.invocationCallOrder;
  const commentary = fetchCommentary.mock.invocationCallOrder;
  const payload = vi.mocked(deps.uploadCharts).mock.invocationCallOrder;
  expect(pages).toHaveLength(Object.values(feedsByCc).flat().length);
  expect(tails).toHaveLength(deps.countries.length);
  expect(commentary).toHaveLength(1);
  expect(payload).toHaveLength(1);
  expect(Math.max(...pages)).toBeLessThan(Math.min(...tails));
  expect(Math.max(...tails)).toBeLessThan(commentary[0]);
  expect(commentary[0]).toBeLessThan(payload[0]);
});

test('publishes the songs charts before failing on a broken contract', async () => {
  const { deps } = makeDeps({
    feedsByCc: { kr: [applePlaylist('pl.kr')], ng: [applePlaylist('pl.ng')] },
    fetchPlaylistPage: vi.fn(async (playlistId: string) => {
      throw new PlaylistPageError(playlistId, 'shape', 'block gone');
    }),
  });

  const result = await crawlAll(deps);

  expect(result.postPublishFaults).toEqual([expect.any(PlaylistContractError)]);
  // The songs axis is the primary one; a fault on the secondary axis must not
  // keep today's charts off the site.
  expect(deps.uploadCharts).toHaveBeenCalledTimes(1);
});

test('reports a country left with no playlists as degraded, not healthy', async () => {
  const { deps } = makeDeps({ feedsByCc: { ng: [applePlaylist('pl.ng')] } });

  const result = await crawlAll(deps);

  expect(result.invalidPlaylistCodes).toEqual(['kr']);
  expect(result.carriedPlaylistCodes).toEqual([]);
});

test('leaves the previous payload untouched when carrying a playlist', async () => {
  // The carried playlist is also live in another storefront, so this run scores
  // it and bakes a value. Sharing the object would write that score back into
  // the payload uploadPrevious republishes.
  const shared = 'pl.shared';
  const stale = { ...playlistMeta(shared), spread: 9 };
  const previous: ChartFile = {
    lastUpdated: '2026-07-19T00:00:00.000Z',
    countries: {
      kr: {
        name: KR.name,
        valid: true,
        tracks: [],
        playlists: [stale],
        playlistsValid: true,
      },
    },
  };
  const { deps } = makeDeps({
    feedsByCc: { ng: [applePlaylist(shared)] },
    fetchPrevious: vi.fn(async () => previous),
  });

  await crawlAll(deps);

  expect(previous.countries.kr.playlists?.[0].spread).toBe(9);
});

test('leaves the previous payload untouched when carrying one failed page', async () => {
  const local = 'pl.kronly';
  const stale = { ...playlistMeta(local), spread: 9 };
  const previous: ChartFile = {
    lastUpdated: '2026-07-19T00:00:00.000Z',
    countries: {
      kr: {
        name: KR.name,
        valid: true,
        tracks: [],
        playlists: [stale],
        playlistsValid: true,
      },
    },
  };
  const { deps } = makeDeps({
    // kr's feed is fine and lists the playlist; only its page fails, so this
    // takes the per-playlist carry rather than the whole-country one. This run
    // scores the playlist at 1, so sharing the object would overwrite the 9.
    feedsByCc: { kr: [applePlaylist(local)], ng: [applePlaylist('pl.ng')] },
    fetchPlaylistPage: vi.fn(async (playlistId: string) => {
      if (playlistId === local) throw new PlaylistPageError(playlistId, 'http', '503');
      return scrapedTracks();
    }),
    fetchPrevious: vi.fn(async () => previous),
  });

  await crawlAll(deps);

  expect(previous.countries.kr.playlists?.[0].spread).toBe(9);
});

test("keeps a carried playlist's last known spread when this run cannot score it", async () => {
  const stale = { ...playlistMeta('pl.stale'), spread: 4 };
  const previous: ChartFile = {
    lastUpdated: '2026-07-19T00:00:00.000Z',
    countries: {
      kr: {
        name: KR.name,
        valid: true,
        tracks: [],
        playlists: [stale],
        playlistsValid: true,
      },
    },
  };
  const { deps } = makeDeps({
    feedsByCc: { ng: [applePlaylist('pl.ng')] },
    fetchPrevious: vi.fn(async () => previous),
  });

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.kr.playlists?.[0].spread).toBe(4);
});

test('reports a fault when playlist pages stop parsing across the run', async () => {
  const { deps } = makeDeps({
    feedsByCc: { kr: [applePlaylist('pl.kr')], ng: [applePlaylist('pl.ng')] },
    fetchPlaylistPage: vi.fn(async (playlistId: string) => {
      throw new PlaylistPageError(playlistId, 'shape', 'block gone');
    }),
  });

  const result = await crawlAll(deps);

  expect(result.postPublishFaults).toEqual([expect.any(PlaylistContractError)]);
});

test('publishes nothing on the playlist axis when it is not wired', async () => {
  const { deps } = makeDeps({ feedsByCc: {} });
  delete deps.playlistAxis;

  const result = await crawlAll(deps);

  expect(result.chartFile.countries.kr.playlists).toBeUndefined();
  expect(result.chartFile.countries.kr.playlistsValid).toBeUndefined();
  expect(result.carriedPlaylistCodes).toEqual([]);
});

test('publishes no charts when a playlist file fails to upload', async () => {
  const { deps } = makeDeps({
    feedsByCc: { kr: [applePlaylist('pl.kr')], ng: [applePlaylist('pl.ng')] },
  });
  deps.playlistAxis!.uploadPlaylistFile = vi.fn(async () => {
    throw new Error('blob write failed');
  });

  await expect(crawlAll(deps)).rejects.toThrow('blob write failed');
  expect(deps.uploadCharts).not.toHaveBeenCalled();
});

// Twelve, so a playlist listed by three of them still passes the locality
// filter, which keeps a quarter of the storefronts or fewer.
const STOREFRONTS: CountryEntry[] = Array.from({ length: 12 }, (_, index) => ({
  ...KR,
  code: `s${String.fromCharCode(97 + index)}`,
  name: `Storefront ${index}`,
}));

const SHARED_BY: Record<string, string[]> = {
  'pl.three': [STOREFRONTS[2], STOREFRONTS[5], STOREFRONTS[9]].map(({ code }) => code),
  'pl.two': [STOREFRONTS[5], STOREFRONTS[10]].map(({ code }) => code),
};

/** A storefront's own listing of a playlist: the id travels, the name and link do not. */
function listedIn(cc: string, id: string): ApplePlaylist {
  return {
    ...applePlaylist(id),
    name: `${id} in ${cc}`,
    appleUrl: `https://music.apple.com/${cc}/playlist/${id}`,
  };
}

/** Every storefront lists one playlist of its own, plus each shared one it carries. */
function sharingFeeds(): Record<string, ApplePlaylist[]> {
  return Object.fromEntries(
    STOREFRONTS.map(({ code }) => [
      code,
      [
        listedIn(code, `pl.only-${code}`),
        ...Object.keys(SHARED_BY)
          .filter((id) => SHARED_BY[id].includes(code))
          .map((id) => listedIn(code, id)),
      ],
    ]),
  );
}

test('writes one playlist file per country entry, however many countries share its id', async () => {
  const feedsByCc = sharingFeeds();
  const entries = Object.entries(feedsByCc).flatMap(([cc, feed]) =>
    feed.map((playlist) => `${cc}/${playlist.id}`),
  );
  const { deps, uploaded } = makeDeps({ feedsByCc, countries: STOREFRONTS });

  await crawlAll(deps);

  const keys = uploaded.map(({ countryCode, file }) => `${countryCode}/${file.id}`);
  expect(keys).toHaveLength(entries.length);
  expect(keys.sort()).toEqual(entries.sort());
});

test("a shared playlist's file in each carrying country holds that country's own lookup", async () => {
  const shared = 'pl.three';
  const { deps, uploaded } = makeDeps({ feedsByCc: sharingFeeds(), countries: STOREFRONTS });

  await crawlAll(deps);

  const written = uploaded.filter(({ file }) => file.id === shared);
  expect(written.map(({ countryCode }) => countryCode).sort()).toEqual(
    [...SHARED_BY[shared]].sort(),
  );
  for (const { countryCode, file } of written) {
    expect(file.tracks.map((track) => track.previewUrl)).toEqual(
      scrapedTracks().map((track) => `https://preview/${countryCode}/${track.id}.m4a`),
    );
  }
});

test('reports how many ids the run asked about against how many resolved', async () => {
  const { deps } = makeDeps({
    feedsByCc: { kr: [applePlaylist('pl.kr')], ng: [applePlaylist('pl.ng')] },
  });

  const result = await crawlAll(deps);

  // Two countries: one songs track and one playlist track each.
  expect(result.lookups).toEqual({ requested: 4, resolved: 4 });
});

test('counts an id the lookup omitted as requested but unresolved', async () => {
  const { deps } = makeDeps({ feedsByCc: {} });
  deps.lookupTracks = vi.fn<BatchLookup>(async () => new Map());

  const result = await crawlAll(deps);

  expect(result.lookups).toEqual({ requested: 2, resolved: 0 });
});

test('counts a silently truncated batch as a shortfall', async () => {
  const { deps } = makeDeps({
    feedsByCc: { kr: [applePlaylist('pl.kr')] },
    fetchPlaylistPage: vi.fn(async () => [
      scrapedTrack('t1', 1),
      scrapedTrack('t2', 2),
      scrapedTrack('t3', 3),
    ]),
  });
  // What an over-sized batch looks like from here: HTTP 200, a valid response,
  // and the tail of the requested ids simply absent.
  deps.lookupTracks = vi.fn<BatchLookup>(
    async (ids, cc) =>
      new Map(
        ids
          .slice(0, -1)
          .map((id) => [id, { id, previewUrl: `https://preview/${cc}/${id}.m4a`, genre: null }]),
      ),
  );

  const result = await crawlAll(deps);

  expect(result.lookups.resolved).toBeLessThan(result.lookups.requested);
});
