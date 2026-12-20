import { beforeEach, expect, test, vi } from 'vitest';

import { CHARTS, CODE_US } from '../../src/lib/__fixtures__';
import { ChartFileSchema, emptyCountry, type ChartFile } from '../../src/lib/chart-schema';
import { BASE_COUNTRIES, COUNTRIES } from '../../src/lib/countries';
import { EXPANSION_COUNTRIES } from '../../src/lib/expansion-countries';
import { SongReleases } from '../../src/lib/song-releases';
import { getJson, getJsonSnapshot, putJson } from '../lib/object-store';
import { AppleRssError } from './apple-rss';
import { loadCrawlPlan, retainedCodesAt } from './market-plan';
import { crawlAll } from './run';

vi.mock('../lib/object-store', () => ({
  getJson: vi.fn(),
  getJsonSnapshot: vi.fn(),
  putJson: vi.fn(),
}));
const version = '00000000-0000-4000-8000-000000000001';
const versions = Object.fromEntries(COUNTRIES.map(({ code }) => [code, version]));
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getJson).mockResolvedValue(versions);
});

function snapshot(entries = COUNTRIES): ChartFile {
  return {
    lastUpdated: '2026-06-02T11:17:00Z',
    countries: Object.fromEntries(
      entries.map((c) => [c.code, { ...CHARTS.countries[CODE_US], name: c.name }]),
    ),
  };
}

test('a refresh publishes the whole catalogue and keeps staged rows on the first run', async () => {
  const live = snapshot(BASE_COUNTRIES);
  const staged = snapshot(EXPANSION_COUNTRIES);
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'current' });
  vi.mocked(getJson).mockResolvedValue(staged);
  const plan = await loadCrawlPlan();
  expect(plan.countries).toEqual(COUNTRIES);
  expect(await plan.fetchPrevious()).toEqual(snapshot());
  expect(getJson).toHaveBeenCalledWith('charts/v1/catalog/initial.json');
  await expect(plan.uploadCharts(snapshot())).rejects.toThrow('Missing song version');
  for (const { code } of COUNTRIES) {
    await plan.uploadSongsTail({ code, lastUpdated: live.lastUpdated, tracks: [] }, true);
  }
  await plan.uploadCharts(snapshot());
  expect(putJson).toHaveBeenCalledWith(
    'charts/v1/charts.json',
    JSON.stringify(snapshot()),
    'current',
  );
});

test('a partial release cannot silently reuse legacy files for a published market', async () => {
  const [market] = EXPANSION_COUNTRIES;
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: snapshot([market]), etag: 'current' });
  vi.mocked(getJson).mockResolvedValue({});
  await expect(loadCrawlPlan()).rejects.toThrow('Missing song version');
  expect(putJson).not.toHaveBeenCalled();
});

test('only matching storefront files from the daily rotation can return between refreshes', async () => {
  const id = 'pl.' + 'a'.repeat(32);
  const file = {
    id,
    lastUpdated: '2026-06-02T04:17:00Z',
    tracks: [{ ...CHARTS.countries[CODE_US].tracks[0], spotifyUrl: undefined }],
  };
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: null, etag: null });
  const plan = await loadCrawlPlan(new Date('2026-06-02T16:17:00Z'));
  vi.mocked(getJson)
    .mockResolvedValueOnce(file)
    .mockResolvedValueOnce({ ...file, lastUpdated: '2026-06-01T16:17:00Z' })
    .mockResolvedValueOnce({ ...file, id: 'pl.' + 'b'.repeat(32) })
    .mockResolvedValueOnce({ ...file, tracks: [] })
    .mockRejectedValueOnce(new Error('unavailable'));
  await expect(plan.canReusePlaylist(CODE_US, id)).resolves.toBe(true);
  expect(getJson).toHaveBeenCalledWith(`charts/v1/playlists/${CODE_US}/${id}.json`);
  for (let i = 0; i < 4; i++) {
    await expect(plan.canReusePlaylist(CODE_US, id)).resolves.toBe(false);
  }
});

test('a complete live chart needs no staging read', async () => {
  const current = snapshot();
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: current, etag: 'live' });
  const plan = await loadCrawlPlan();
  expect(await plan.fetchPrevious()).toEqual(current);
  expect(getJson).toHaveBeenCalledExactlyOnceWith(
    `charts/v1/songs/releases/${Date.parse(current.lastUpdated)}.json`,
  );
});

test('a missing object permits a first publication but an invalid snapshot stops a refresh', async () => {
  vi.mocked(getJsonSnapshot)
    .mockResolvedValueOnce({ value: null, etag: null })
    .mockResolvedValueOnce({ value: null, etag: 'bad' });
  const plan = await loadCrawlPlan();
  expect(plan.countries).toEqual(COUNTRIES);
  expect(await plan.fetchPrevious()).toBeNull();
  await expect(loadCrawlPlan()).rejects.toThrow();
});

test('an old checkout cannot remove published markets', async () => {
  const current = snapshot();
  current.countries.zz = emptyCountry('Unknown');
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: current, etag: 'live' });
  await expect(loadCrawlPlan()).rejects.toThrow('outside this checkout');
});

test('a missing initial snapshot still permits the first full refresh', async () => {
  const current = snapshot(BASE_COUNTRIES);
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: current, etag: 'live' });
  vi.mocked(getJson).mockResolvedValue(null);
  const plan = await loadCrawlPlan();
  expect(plan.countries).toEqual(COUNTRIES);
  expect(await plan.fetchPrevious()).toEqual(current);
});

test('each daily chart refreshes once across the four Worker runs', () => {
  const slots = [4, 11, 16, 22].map((hour) =>
    retainedCodesAt(new Date(Date.UTC(2026, 0, 1, hour, 17))),
  );
  const batches = slots.map((kept) => EXPANSION_COUNTRIES.filter((c) => !kept.has(c.code)));
  expect(batches.map((batch) => batch.length)).toEqual([26, 25, 25, 25]);
  expect(batches.flat()).toHaveLength(EXPANSION_COUNTRIES.length);
  expect(new Set(batches.flat())).toEqual(new Set(EXPANSION_COUNTRIES));
  for (const kept of slots) expect(BASE_COUNTRIES.some((c) => kept.has(c.code))).toBe(false);
  expect(retainedCodesAt(new Date('2026-01-02T00:16:00Z'))).toEqual(slots.at(-1));
  expect(retainedCodesAt(new Date('2026-01-02T00:17:00Z'))).toEqual(slots[0]);
  expect(retainedCodesAt(new Date('2026-01-02T04:16:00Z'))).toEqual(slots[0]);
  expect(retainedCodesAt(new Date('2026-01-02T10:30:00Z'))).toEqual(slots[1]);
  expect(retainedCodesAt(new Date('2026-01-02T04:17:00Z'))).toEqual(slots[0]);
});

test('only matching, published tails can replace a feed request', async () => {
  const live = snapshot();
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'live' });
  const plan = await loadCrawlPlan(new Date('2026-01-01T04:17:00Z'));
  const [due, retained] = EXPANSION_COUNTRIES;
  const code = retained.code;
  const file = { code, lastUpdated: live.lastUpdated, tracks: [] };
  expect(plan.retainedPlaylistCodes.has(due.code)).toBe(false);
  expect(plan.retainedPlaylistCodes.has(retained.code)).toBe(true);
  expect(await plan.readRetainedTail(due.code)).toBeNull();
  expect(getJson).toHaveBeenCalledTimes(1);
  vi.mocked(getJson).mockRejectedValueOnce(new Error('offline'));
  expect(await plan.readRetainedTail(code)).toBeNull();
  for (const bad of [
    null,
    {},
    { ...file, code: due.code },
    { ...file, lastUpdated: '2026-06-02T12:00:00Z' },
    { ...file, tracks: live.countries[code].tracks },
  ]) {
    vi.mocked(getJson).mockResolvedValueOnce(bad);
    expect(await plan.readRetainedTail(code)).toBeNull();
  }
  vi.mocked(getJson).mockResolvedValueOnce(file);
  expect(await plan.readRetainedTail(code)).toEqual(file);
  expect(getJson).toHaveBeenCalledWith(`charts/v1/songs/${version}/${code}.json`);
});

test('staging can recover a failed first refresh without blocking publication when unreadable', async () => {
  const [market] = EXPANSION_COUNTRIES;
  const live = snapshot();
  live.countries[market.code] = emptyCountry(market.name);
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'live' });
  vi.mocked(getJson)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(versions)
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce(versions)
    .mockResolvedValueOnce(snapshot([market]));
  expect(await (await loadCrawlPlan()).fetchPrevious()).toEqual(live);
  expect(await (await loadCrawlPlan()).fetchPrevious()).toEqual(live);
  const repaired = snapshot();
  repaired.countries[market.code].playlistsValid = false;
  expect(await (await loadCrawlPlan()).fetchPrevious()).toEqual(repaired);
});

test('repairing a songs chart preserves its live playlists until their own refresh', async () => {
  const market = EXPANSION_COUNTRIES[1];
  const live = snapshot();
  const playlists = [{ id: 'pl.' + 'a'.repeat(32), name: 'Saved' }];
  live.countries[market.code] = { ...emptyCountry(market.name), playlists, playlistsValid: true };
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'live' });
  vi.mocked(getJson)
    .mockResolvedValueOnce(snapshot([market]))
    .mockResolvedValueOnce(versions)
    .mockResolvedValueOnce({
      code: market.code,
      lastUpdated: live.lastUpdated,
      tracks: [],
    });
  const plan = await loadCrawlPlan(new Date('2026-01-01T04:17:00Z'));
  expect(plan.retainedPlaylistCodes.has(market.code)).toBe(true);
  expect((await plan.fetchPrevious())?.countries[market.code]).toMatchObject({
    valid: true,
    playlistsValid: true,
    playlists,
  });
  expect(await plan.readRetainedTail(market.code)).toBeNull();
});

test('only tails published with the initial catalogue can supply missing live markets', async () => {
  const market = EXPANSION_COUNTRIES[1];
  const live = snapshot(BASE_COUNTRIES);
  const staged = snapshot([market]);
  staged.lastUpdated = '2026-06-02T13:00:00Z';
  const file = { code: market.code, lastUpdated: staged.lastUpdated, tracks: [] };
  vi.mocked(getJsonSnapshot).mockResolvedValue({ value: live, etag: 'live' });
  vi.mocked(getJson)
    .mockResolvedValueOnce(staged)
    .mockResolvedValueOnce(file)
    .mockResolvedValueOnce({ ...file, lastUpdated: '2026-06-02T13:00:01Z' });
  const plan = await loadCrawlPlan(new Date('2026-01-01T04:17:00Z'));
  expect(await plan.readRetainedTail(market.code)).toEqual(file);
  expect(await plan.readRetainedTail(market.code)).toBeNull();
});

test('interrupted publication cannot mix a new tail or new spread with an older chart', async () => {
  const market = EXPANSION_COUNTRIES[0];
  const code = market.code;
  const song = CHARTS.countries[CODE_US].tracks[0];
  const rows = Array.from({ length: 26 }, (_, i) => ({
    ...song,
    rank: i + 1,
    spread: 1,
    appleUrl: `https://music.apple.com/${code}/album/a/1?i=${i + 1}`,
  }));
  let current = snapshot([market]);
  current.countries[code].tracks = rows.slice(0, 25);
  const previousTail = { code, lastUpdated: current.lastUpdated, tracks: rows.slice(25) };
  const files = new Map<string, unknown>([
    ['charts/v1/songs/releases/' + Date.parse(current.lastUpdated) + '.json', { [code]: version }],
    [`charts/v1/songs/${version}/${code}.json`, previousTail],
  ]);
  vi.mocked(getJsonSnapshot).mockImplementation(async () => ({ value: current, etag: 'current' }));
  vi.mocked(getJson).mockImplementation(async (key) => files.get(key) ?? null);
  let interrupt = true;
  vi.mocked(putJson).mockImplementation(async (key, body, etag) => {
    if (key === 'charts/v1/charts.json') {
      if (interrupt) throw new Error('interrupted');
      current = ChartFileSchema.parse(JSON.parse(body));
    } else {
      if (files.has(key) || etag !== null) throw new Error('overwriting a published file');
      files.set(key, JSON.parse(body));
    }
    return 'uploaded';
  });
  const start = new Date('2026-06-03T04:17:00Z');
  const interrupted = await loadCrawlPlan(start);
  await interrupted.uploadSongsTail({
    ...previousTail,
    tracks: [{ ...rows[24], rank: 26, spread: 2 }],
  });
  await expect(
    interrupted.uploadCharts({ ...current, lastUpdated: start.toISOString() }),
  ).rejects.toThrow('interrupted');
  interrupt = false;
  const retry = new Date('2026-06-04T04:17:00Z');
  const result = await crawlAll({
    ...(await loadCrawlPlan(retry)),
    countries: [market],
    now: () => retry,
    fetchRss: async () => {
      throw new AppleRssError(code, 'offline');
    },
    lookupTracks: async () => new Map(),
    triggerRevalidate: async () => {},
  });
  expect(result.carriedCodes).toEqual([code]);
  const next = await loadCrawlPlan(new Date('2026-06-04T11:17:00Z'));
  const retained = await next.readRetainedTail(code);
  expect(retained).toEqual(previousTail);
  expect(current.countries[code].tracks.at(-1)?.appleUrl).not.toBe(retained?.tracks[0].appleUrl);
});

test.each([false, true])(
  'an unreadable tail recovers from its original publication before claiming exclusivity (versioned %s)',
  async (versioned) => {
    const [fresh, missing] = EXPANSION_COUNTRIES;
    const staged = snapshot([missing]);
    const row = CHARTS.countries[CODE_US].tracks[0];
    const songUrl = (market: string, id: number) =>
      `https://music.apple.com/${market}/album/a/1?i=${id}`;
    staged.countries[missing.code].tracks = Array.from({ length: 25 }, (_, i) => ({
      ...row,
      rank: i + 1,
      appleUrl: songUrl(missing.code, i + 1),
    }));
    const deep = { ...row, rank: 26, appleUrl: songUrl(missing.code, 99), spread: 1 };
    const old = versioned ? staged : snapshot(BASE_COUNTRIES);
    const key = 'charts/v1/songs/' + (versioned ? version + '/' : '') + missing.code + '.json';
    const files = new Map<string, unknown>([['charts/v1/catalog/initial.json', staged]]);
    vi.mocked(getJsonSnapshot).mockImplementation(async () => ({
      value: files.get('charts/v1/charts.json') ?? old,
      etag: 'live',
    }));
    if (versioned)
      files.set('charts/v1/songs/releases/' + Date.parse(old.lastUpdated) + '.json', {
        [missing.code]: version,
      });
    vi.mocked(getJson).mockImplementation(async (path) => {
      if (path === key && !files.has(key)) throw new Error('offline');
      return files.get(path) ?? null;
    });
    vi.mocked(putJson).mockImplementation(async (key, body) => {
      files.set(key, JSON.parse(body));
      return 'saved';
    });
    const started = new Date('2026-06-03T04:17:00Z');
    const result = await crawlAll({
      ...(await loadCrawlPlan(started)),
      countries: [missing, fresh],
      now: () => started,
      fetchRss: async (code) => {
        if (code === missing.code) throw new AppleRssError(code, 'offline');
        return [{ ...row, id: '1', name: 'new song', appleUrl: songUrl(fresh.code, 99) }];
      },
      lookupTracks: async () =>
        new Map([
          ['1', { id: '1', previewUrl: 'https://audio-ssl.itunes.apple.com/preview/1.m4a' }],
        ]),
      triggerRevalidate: async () => {},
    });
    expect(result.carriedCodes).toEqual([missing.code]);
    expect(result.chartFile.countries[fresh.code].tracks[0].name).toBe('new song');
    expect(result.chartFile.countries[missing.code].tracks[0].name).toBe(row.name);
    const published = SongReleases.parse(
      files.get('charts/v1/songs/releases/' + started.getTime() + '.json'),
    );
    expect(result.chartFile.countries[fresh.code].tracks[0].spread).toBeUndefined();
    expect(published[missing.code]).toEqual({
      recover: versioned ? version : null,
      publishedAt: Date.parse(staged.lastUpdated),
    });
    expect(published[fresh.code]).toBeTypeOf('string');
    const next = await loadCrawlPlan(new Date('2026-06-03T16:17:00Z'));
    expect(await next.readRetainedTail(missing.code)).toBeNull();
    const file = { code: missing.code, lastUpdated: staged.lastUpdated, tracks: [deep] };
    files.set(key, { ...file, lastUpdated: started.toISOString() });
    expect(await next.readRetainedTail(missing.code)).toBeNull();
    files.set(key, file);
    expect(await next.readRetainedTail(missing.code)).toEqual(file);
    const retry = new Date('2026-06-03T11:17:00Z');
    const restored = await crawlAll({
      ...(await loadCrawlPlan(retry)),
      countries: [missing, fresh],
      now: () => retry,
      fetchRss: async (code) => {
        throw new AppleRssError(code, 'offline');
      },
      lookupTracks: async () => new Map(),
      triggerRevalidate: async () => {},
    });
    expect(restored.chartFile.countries[fresh.code].tracks[0].spread).toBe(2);
    const after = await loadCrawlPlan(new Date('2026-06-03T16:17:00Z'));
    expect((await after.readRetainedTail(missing.code))?.tracks).toEqual([{ ...deep, spread: 2 }]);
  },
);
