import { expect, test, vi } from 'vitest';

import type { ApplePlaylist } from './apple-playlists';
import { crawlCountryPlaylists, isContractBroken, type PlaylistAxisDeps } from './crawl-playlists';
import { ItunesLookupError, LOOKUP_BATCH_MAX, type LookupResult } from './itunes-lookup';
import type { BatchLookup } from './lookup-retry';
import { PlaylistPageError, type PlaylistTrack } from './playlist-page';

const NOW = new Date('2026-07-20T00:00:00.000Z');
const now = () => NOW;

function applePlaylist(id: string): ApplePlaylist {
  return {
    id,
    name: `${id} name`,
    appleUrl: `https://music.apple.com/kr/playlist/${id}`,
    artworkUrl: `https://art/${id}/600x600bb.jpg`,
  };
}

function scrapedTrack(id: string, rank: number): PlaylistTrack {
  return {
    rank,
    id,
    name: `track ${id}`,
    artist: `artist ${id}`,
    appleUrl: `https://music.apple.com/kr/album/x?i=${id}`,
    artworkUrl: `https://art/track/${id}/600x600bb.jpg`,
  };
}

function lookupResolvingAll(): BatchLookup {
  return vi.fn<BatchLookup>(async (ids) => {
    const resolved = new Map<string, LookupResult>();
    for (const id of ids) {
      resolved.set(id, { id, previewUrl: `https://preview/${id}.m4a` });
    }
    return resolved;
  });
}

function makeDeps(overrides: Partial<PlaylistAxisDeps> = {}): PlaylistAxisDeps {
  return {
    fetchPlaylistPage: vi.fn(async () => [scrapedTrack('t1', 1), scrapedTrack('t2', 2)]),
    lookupTracks: lookupResolvingAll(),
    ...overrides,
  };
}

test('limits in-flight pages and preserves feed order when later pages finish first', async () => {
  const selected = Array.from({ length: 9 }, (_, i) => applePlaylist('pl.' + i));
  let active = 0,
    peak = 0;
  const deps = makeDeps({
    fetchPlaylistPage: async (id) => {
      active++;
      peak = Math.max(peak, active);
      await Promise.resolve();
      if (id === selected[0].id) await Promise.resolve();
      active--;
      return [scrapedTrack(id, 1)];
    },
  });
  const result = await crawlCountryPlaylists('xx', selected, deps, now);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(4);
  expect(result.files.map((file) => file.id)).toEqual(selected.map((p) => p.id));
});

test('returns metadata and a track file for each scraped playlist', async () => {
  const selected = [applePlaylist('pl.a'), applePlaylist('pl.b')];

  const result = await crawlCountryPlaylists('kr', selected, makeDeps(), now);

  expect([...result.byId.keys()]).toEqual(['pl.a', 'pl.b']);
  expect(result.files.map((f) => f.id)).toEqual(['pl.a', 'pl.b']);
  expect(result.byId.size).toBeGreaterThan(0);
});

test("carries only the feed's id and name onto the metadata", async () => {
  const playlist = applePlaylist('pl.a');

  const result = await crawlCountryPlaylists('kr', [playlist], makeDeps(), now);

  expect(result.byId.get('pl.a')).toStrictEqual({ id: playlist.id, name: playlist.name });
});

test("stamps each track file with the run's timestamp", async () => {
  const result = await crawlCountryPlaylists('kr', [applePlaylist('pl.a')], makeDeps(), now);

  expect(result.files[0].lastUpdated).toBe(NOW.toISOString());
});

test('keeps a track whose preview did not resolve', async () => {
  const deps = makeDeps({
    lookupTracks: vi.fn<BatchLookup>(async () => new Map()),
  });

  const result = await crawlCountryPlaylists('kr', [applePlaylist('pl.a')], deps, now);

  expect(result.files[0].tracks.every((t) => t.previewUrl === null)).toBe(true);
  expect(result.files[0].tracks).toHaveLength(2);
});

test('skips a playlist whose page failed, keeping the others', async () => {
  const failingId = 'pl.a';
  const deps = makeDeps({
    fetchPlaylistPage: vi.fn(async (playlistId: string) => {
      if (playlistId === failingId)
        throw new PlaylistPageError(playlistId, 'http', '404 Not Found');
      return [scrapedTrack('t1', 1)];
    }),
  });

  const result = await crawlCountryPlaylists(
    'kr',
    [applePlaylist(failingId), applePlaylist('pl.b')],
    deps,
    now,
  );

  expect([...result.byId.keys()]).toEqual(['pl.b']);
  expect(result.failedIds.length).toBe(1);
  expect(result.pagesAttempted).toBe(2);
});

test('reports the axis invalid when every page failed', async () => {
  const deps = makeDeps({
    fetchPlaylistPage: vi.fn(async (playlistId: string) => {
      throw new PlaylistPageError(playlistId, 'shape', 'block gone');
    }),
  });

  const result = await crawlCountryPlaylists('kr', [applePlaylist('pl.a')], deps, now);

  expect(result.byId.size).toBe(0);
  expect(result.files).toHaveLength(0);
});

test('rethrows an error that is not a page failure', async () => {
  const deps = makeDeps({
    fetchPlaylistPage: vi.fn(async () => {
      throw new TypeError('unexpected');
    }),
  });

  await expect(crawlCountryPlaylists('kr', [applePlaylist('pl.a')], deps, now)).rejects.toThrow(
    'unexpected',
  );
});

test('reads ordinary churn as intact', () => {
  expect(isContractBroken(10, 2)).toBe(false);
});

test('reads most pages failing together as a broken contract', () => {
  expect(isContractBroken(10, 9)).toBe(true);
});

test('reads no attempts as intact rather than broken', () => {
  expect(isContractBroken(0, 0)).toBe(false);
});

test('resolves the whole country in one pass, not one per playlist', async () => {
  const lookupTracks = vi.fn<BatchLookup>(async (ids) => {
    const resolved = new Map<string, LookupResult>();
    for (const id of ids) {
      resolved.set(id, {
        id,
        previewUrl: `https://preview/${id}.m4a`,
      });
    }
    return resolved;
  });
  const deps = makeDeps({
    lookupTracks,
    fetchPlaylistPage: vi.fn(async (playlistId: string) => [
      scrapedTrack(`${playlistId}-a`, 1),
      scrapedTrack(`${playlistId}-b`, 2),
    ]),
  });

  await crawlCountryPlaylists(
    'kr',
    [applePlaylist('pl.a'), applePlaylist('pl.b'), applePlaylist('pl.c')],
    deps,
    now,
  );

  expect(lookupTracks).toHaveBeenCalledTimes(1);
  expect(lookupTracks.mock.calls[0][0]).toHaveLength(6);
});

test('asks about a track shared by two playlists only once', async () => {
  const shared = 't-shared';
  const lookupTracks = vi.fn<BatchLookup>(
    async (ids) => new Map(ids.map((id) => [id, { id, previewUrl: `https://preview/${id}.m4a` }])),
  );
  const deps = makeDeps({
    lookupTracks,
    fetchPlaylistPage: vi.fn(async (playlistId: string) => [
      scrapedTrack(shared, 1),
      scrapedTrack(`${playlistId}-own`, 2),
    ]),
  });

  const result = await crawlCountryPlaylists(
    'kr',
    [applePlaylist('pl.a'), applePlaylist('pl.b')],
    deps,
    now,
  );

  const asked = lookupTracks.mock.calls[0][0];
  expect(asked.filter((id) => id === shared)).toHaveLength(1);
  expect(asked).toHaveLength(3);
  for (const file of result.files) {
    expect(file.tracks.find((t) => t.rank === 1)?.previewUrl).not.toBeNull();
  }
});

test('gives every playlist track a Spotify search link', async () => {
  const deps = makeDeps({
    fetchPlaylistPage: vi.fn(async () => [
      { ...scrapedTrack('t1', 1), name: 'Ice Cream', artist: '연준' },
    ]),
  });

  const result = await crawlCountryPlaylists('kr', [applePlaylist('pl.a')], deps, now);

  expect(result.files[0].tracks[0].spotifyUrl).toBe(
    'https://open.spotify.com/search/Ice%20Cream%20%EC%97%B0%EC%A4%80',
  );
});

test('still resolves the survivors when one page failed', async () => {
  const lookupTracks = vi.fn<BatchLookup>(
    async (ids) => new Map(ids.map((id) => [id, { id, previewUrl: `https://preview/${id}.m4a` }])),
  );
  const deps = makeDeps({
    lookupTracks,
    fetchPlaylistPage: vi.fn(async (playlistId: string) => {
      if (playlistId === 'pl.a') throw new PlaylistPageError(playlistId, 'http', '503');
      return [scrapedTrack('t1', 1)];
    }),
  });

  const result = await crawlCountryPlaylists(
    'kr',
    [applePlaylist('pl.a'), applePlaylist('pl.b')],
    deps,
    now,
  );

  expect(result.failedIds).toEqual(['pl.a']);
  expect(lookupTracks.mock.calls[0][0]).toEqual(['t1']);
});

test('keeps previews from a successful batch after an earlier lookup fails', async () => {
  const tracks = Array.from({ length: LOOKUP_BATCH_MAX + 1 }, (_, i) =>
    scrapedTrack(`track-${i}`, i + 1),
  );
  const lookupTracks = vi.fn<BatchLookup>(async (ids, cc) => {
    if (ids.length === LOOKUP_BATCH_MAX) {
      throw new ItunesLookupError(ids, cc, 'http', '503');
    }
    return new Map(ids.map((id) => [id, { id, previewUrl: `https://preview/${id}.m4a` }]));
  });
  const deps = makeDeps({ lookupTracks, fetchPlaylistPage: async () => tracks });

  const result = await crawlCountryPlaylists('kr', [applePlaylist('pl.a')], deps, now);

  expect(lookupTracks.mock.calls.map(([ids]) => ids.length)).toEqual([LOOKUP_BATCH_MAX, 1]);
  expect(result.lookups).toEqual({ requested: tracks.length, resolved: 1 });
  expect(
    result.files[0].tracks.slice(0, LOOKUP_BATCH_MAX).every((t) => t.previewUrl === null),
  ).toBe(true);
  expect(result.files[0].tracks.at(-1)?.previewUrl).toBe(
    `https://preview/${tracks.at(-1)?.id}.m4a`,
  );
});

test('does not start another lookup batch after aborting', async () => {
  const controller = new AbortController();
  const tracks = Array.from({ length: LOOKUP_BATCH_MAX + 1 }, (_, i) =>
    scrapedTrack(`track-${i}`, i + 1),
  );
  const lookupTracks = vi.fn<BatchLookup>(async () => {
    controller.abort();
    return new Map();
  });
  const deps = makeDeps({
    signal: controller.signal,
    lookupTracks,
    fetchPlaylistPage: async () => tracks,
  });

  await expect(crawlCountryPlaylists('kr', [applePlaylist('pl.a')], deps, now)).rejects.toThrow();
  expect(lookupTracks).toHaveBeenCalledTimes(1);
});
