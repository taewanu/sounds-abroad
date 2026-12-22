import {
  EAGER_TRACK_COUNT,
  type ChartFile,
  type Country,
  type Playlist,
  type PlaylistFile,
  type SongsTailFile,
  type Track,
  emptyCountry,
} from '../../src/lib/chart-schema';
import { bakeSpread, bakeGem } from '../../src/lib/chart-spread';
import {
  DEFAULT_LANG,
  commentaryForTrack,
  commentaryKey,
  type CommentaryStore,
} from '../../src/lib/commentary-store';
import { BASE_COUNTRIES, type CountryEntry } from '../../src/lib/countries';
import { spotifySearchUrl } from '../../src/lib/spotify-search-url';
import { isActiveCard } from '../commentary/active-card';
import { ApplePlaylistsError, type ApplePlaylist } from './apple-playlists';
import { AppleRssError, type AppleRssTrack } from './apple-rss';
import {
  crawlCountryPlaylists,
  isContractBroken,
  type CountryPlaylistsResult,
} from './crawl-playlists';
import { DATA_CACHE_ENTRY_CAP, DATA_CACHE_TARGET_SIZE } from './data-cache-entry';
import { batchIds, ItunesLookupError, type LookupTally } from './itunes-lookup';
import type { BatchLookup } from './lookup-retry';
import type { PlaylistTrack } from './playlist-page';
import { countPlaylistSpread, selectLocalPlaylists } from './playlist-selection';
import { SpotifyResolveError, type SpotifyResolver } from './spotify-resolve';
import type { Throttle } from './throttle';

export interface SpotifyResolution {
  resolve: SpotifyResolver;
  throttle: Throttle;
}

export interface CrawlCountryDeps {
  signal?: AbortSignal;
  cc: string;
  name: string;
  // Each iTunes retry must take a fresh slot on the shared throttle.
  fetchRss: (cc: string) => Promise<AppleRssTrack[]>;
  lookupTracks: BatchLookup;
  spotify?: SpotifyResolution;
}

export interface CrawlCountryResult {
  cc: string;
  country: Country;
  lookups: LookupTally;
}

export interface CrawlAllDeps {
  signal?: AbortSignal;
  countries: readonly CountryEntry[];
  fetchRss: (cc: string) => Promise<AppleRssTrack[]>;
  lookupTracks: BatchLookup;
  spotify?: SpotifyResolution;
  uploadCharts: (
    chartFile: ChartFile,
    unavailable: readonly string[],
  ) => Promise<{ url: string; entrySize: number }>;
  uploadSongsTail: (file: SongsTailFile, unchanged?: boolean) => Promise<unknown>;
  triggerRevalidate: () => Promise<void>;
  fetchPrevious?: () => Promise<ChartFile | null>;
  readPreviousTail?: (code: string) => Promise<SongsTailFile | null>;
  retainedPlaylistCodes?: ReadonlySet<string>;
  canReusePlaylist?: (code: string, id: string) => Promise<boolean>;
  readRetainedTail?: (code: string) => Promise<SongsTailFile | null>;
  uploadPrevious?: (chartFile: ChartFile) => Promise<unknown>;
  // Resolve an unavailable store as null so carried cards still undergo expiry checks.
  fetchCommentary?: () => Promise<CommentaryStore | null>;
  lang?: string;
  now?: () => Date;
  playlistAxis?: PlaylistAxisWiring;
}

export interface PlaylistAxisWiring {
  fetchPlaylists: (cc: string) => Promise<ApplePlaylist[]>;
  fetchPlaylistPage: (playlistId: string, appleUrl: string) => Promise<PlaylistTrack[]>;
  // Storefronts can serve different tracks under the same playlist ID.
  uploadPlaylistFile: (countryCode: string, file: PlaylistFile) => Promise<unknown>;
}

export class PostPublishError extends Error {}

// Individual playlists disappear, so only widespread failures indicate a broken parser.
export class PlaylistContractError extends PostPublishError {
  constructor(
    public readonly pagesAttempted: number,
    public readonly pageFailures: number,
  ) {
    super(
      `playlist page contract looks broken: ${pageFailures}/${pagesAttempted} pages failed to parse across the run`,
    );
    this.name = 'PlaylistContractError';
  }
}

// An oversized response bypasses the cache and sends every read to the store.
export class CacheHeadroomError extends PostPublishError {
  constructor(public readonly entrySize: number) {
    super(
      `chart file takes ${entrySize} of the ${DATA_CACHE_ENTRY_CAP} characters a data-cache entry may hold, past the ${DATA_CACHE_TARGET_SIZE} that keeps its headroom`,
    );
    this.name = 'CacheHeadroomError';
  }
}

export interface CrawlAllResult {
  url: string;
  chartFile: ChartFile;
  // Null when the store bake was skipped, zero when no rows matched.
  bakedCommentaryRows: number | null;
  lookups: LookupTally;
  carriedCodes: string[];
  carriedPlaylistCodes: string[];
  invalidPlaylistCodes: string[];
  postPublishFaults: PostPublishError[];
}

export function throwPostPublishFaults(faults: readonly PostPublishError[]): void {
  if (faults.length === 1) throw faults[0];
  if (faults.length > 1) throw new PostPublishError(faults.map((f) => f.message).join('; '));
}

export interface ValiditySummary {
  total: number;
  validCount: number;
  invalidCodes: string[];
}

export function summarizeValidity(chartFile: ChartFile): ValiditySummary {
  const entries = Object.entries(chartFile.countries);
  const invalidCodes = entries.filter(([, c]) => !c.valid).map(([cc]) => cc);
  return {
    total: entries.length,
    validCount: entries.length - invalidCodes.length,
    invalidCodes,
  };
}

async function spotifyUrlFor(
  name: string,
  artist: string,
  cc: string,
  spotify: SpotifyResolution | undefined,
): Promise<string> {
  if (!spotify) return spotifySearchUrl(name, artist);
  try {
    return await spotify.throttle(() => spotify.resolve(name, artist));
  } catch (err) {
    if (!(err instanceof SpotifyResolveError)) throw err;
    console.warn(`[crawl ${cc}] spotify resolve ${err.kind} for "${name}": ${err.message}`);
    return spotifySearchUrl(name, artist);
  }
}

async function previewUrlsFor(
  ids: readonly string[],
  cc: string,
  lookupTracks: BatchLookup,
  signal?: AbortSignal,
): Promise<{ previews: Map<string, string>; lookups: LookupTally }> {
  const previews = new Map<string, string>();

  for (const batch of batchIds(ids)) {
    signal?.throwIfAborted();
    try {
      const resolved = await lookupTracks(batch, cc);
      for (const [id, result] of resolved) {
        previews.set(id, result.previewUrl);
      }
    } catch (err) {
      if (!(err instanceof ItunesLookupError)) throw err;
      console.warn(`[crawl ${cc}] lookup ${err.kind} for ${batch.length} ids: ${err.message}`);
    }
  }

  return {
    previews,
    lookups: { requested: ids.length, resolved: previews.size },
  };
}

const baseMarketCodes = new Set(BASE_COUNTRIES.map(({ code }) => code));

export async function crawlCountry(deps: CrawlCountryDeps): Promise<CrawlCountryResult> {
  const { cc, name, fetchRss, lookupTracks } = deps;
  const spotify = baseMarketCodes.has(cc) ? deps.spotify : undefined;

  let rssTracks: AppleRssTrack[];
  try {
    rssTracks = await fetchRss(cc);
  } catch (err) {
    if (!(err instanceof AppleRssError)) throw err;
    console.warn(`[crawl ${cc}] RSS failed: ${err.message}`);
    return {
      cc,
      country: emptyCountry(name),
      lookups: { requested: 0, resolved: 0 },
    };
  }

  deps.signal?.throwIfAborted();
  const [{ previews, lookups }, spotifyUrls] = await Promise.all([
    previewUrlsFor(
      rssTracks.map((rss) => rss.id),
      cc,
      lookupTracks,
      deps.signal,
    ),
    Promise.all(rssTracks.map((rss) => spotifyUrlFor(rss.name, rss.artist, cc, spotify))),
  ]);

  const tracks: Track[] = rssTracks.map((rss, index) => ({
    rank: rss.rank,
    name: rss.name,
    artist: rss.artist,
    previewUrl: previews.get(rss.id) ?? null,
    artworkUrl: rss.artworkUrl,
    appleUrl: rss.appleUrl,
    spotifyUrl: spotifyUrls[index],
  }));

  // A failed lookup batch can leave a valid feed with no playable tracks.
  const playable = tracks.some((t) => t.previewUrl !== null);
  if (tracks.length > 0 && !playable) {
    console.warn(`[crawl ${cc}] all ${tracks.length} lookups failed, zero playable previews`);
  }

  return { cc, country: { name, valid: playable, tracks }, lookups };
}

export function bakeCommentary(
  countries: ChartFile['countries'],
  store: CommentaryStore | null,
  lang: string,
  now: Date,
): number | null {
  let bakedRows = 0;
  for (const country of Object.values(countries)) {
    const tracks = country.localGem ? [...country.tracks, country.localGem] : country.tracks;
    for (const track of tracks) {
      // Omitting empty fields keeps the chart payload under the cache limit.
      const commentary = store
        ? commentaryForTrack(store, lang, track.artist, track.name)
        : track.commentary;
      if (
        commentary &&
        isActiveCard(commentaryKey(lang, track.artist, track.name), commentary, now)
      ) {
        track.commentary = commentary;
        bakedRows++;
      } else {
        delete track.commentary;
      }
    }
  }
  return store ? bakedRows : null;
}

async function publishSongsTails(
  countriesMap: ChartFile['countries'],
  carriedCodes: readonly string[],
  retained: ReadonlyMap<string, SongsTailFile>,
  upload: CrawlAllDeps['uploadSongsTail'],
  now: () => Date,
  signal?: AbortSignal,
): Promise<void> {
  const carried = new Set(carriedCodes);
  for (const [code, country] of Object.entries(countriesMap)) {
    if (carried.has(code) && !retained.has(code)) continue;
    const tail = country.tracks.slice(EAGER_TRACK_COUNT);
    countriesMap[code] = {
      ...country,
      tracks: country.tracks.slice(0, EAGER_TRACK_COUNT),
    };
    if (!country.valid) continue;
    const saved = retained.get(code);
    const unchanged = saved && tail.every((track, i) => track.spread === saved.tracks[i].spread);
    signal?.throwIfAborted();
    await upload(
      {
        code,
        lastUpdated: saved?.lastUpdated ?? now().toISOString(),
        tracks: tail,
      },
      unchanged,
    );
  }
}

export interface PlaylistAxisOutcome {
  playlists?: Playlist[];
  playlistsValid: boolean;
  carriedIds: string[];
}

export interface PlaylistAttempt {
  selected: readonly ApplePlaylist[];
  result: CountryPlaylistsResult;
}

export function resolvePlaylistAxis(
  cc: string,
  attempt: PlaylistAttempt | null,
  prior: Country | undefined,
): PlaylistAxisOutcome {
  const priorPlaylists = prior?.playlistsValid ? (prior.playlists ?? []) : [];

  if (!attempt) {
    if (priorPlaylists.length === 0) {
      console.warn(`[crawl ${cc}] playlist feed failed with no prior data`);
      return { playlistsValid: false, carriedIds: [] };
    }
    console.log(
      `[crawl ${cc}] playlist feed failed, carried forward last-good (${priorPlaylists.length} playlists)`,
    );
    return {
      playlists: priorPlaylists,
      playlistsValid: true,
      carriedIds: priorPlaylists.map((playlist) => playlist.id),
    };
  }

  const priorById = new Map(priorPlaylists.map((p) => [p.id, p]));
  const playlists: Playlist[] = [];
  const carriedIds: string[] = [];

  // Feed order determines chart order even when a page fails.
  for (const selected of attempt.selected) {
    const fresh = attempt.result.byId.get(selected.id);
    if (fresh) {
      playlists.push(fresh);
      continue;
    }
    const stale = priorById.get(selected.id);
    if (stale) {
      playlists.push(stale);
      carriedIds.push(selected.id);
    }
  }

  if (playlists.length === 0) {
    console.warn(`[crawl ${cc}] playlist axis produced nothing publishable`);
    return { playlistsValid: false, carriedIds: [] };
  }

  if (carriedIds.length > 0) {
    console.log(`[crawl ${cc}] carried forward ${carriedIds.length} playlist(s) whose page failed`);
  }

  return { playlists, playlistsValid: true, carriedIds };
}

export async function crawlAll(deps: CrawlAllDeps): Promise<CrawlAllResult> {
  const { fetchRss, lookupTracks, spotify, uploadCharts, triggerRevalidate } = deps;
  const countries = deps.countries;
  const now = deps.now ?? (() => new Date());

  console.log(`[crawl] building catalogue (${countries.length} countries)...`);

  const previous = deps.fetchPrevious ? await deps.fetchPrevious() : null;

  const countriesMap: ChartFile['countries'] = {};
  const carriedCodes: string[] = [];
  const retained = new Map<string, SongsTailFile>();
  const lookups: LookupTally = { requested: 0, resolved: 0 };
  const feeds = new Map<string, ApplePlaylist[]>();
  let attempted = 0;
  for (const entry of countries) {
    deps.signal?.throwIfAborted();
    if (deps.playlistAxis) {
      try {
        feeds.set(entry.code, await deps.playlistAxis.fetchPlaylists(entry.code));
      } catch (err) {
        if (!(err instanceof ApplePlaylistsError)) throw err;
        console.warn(`[crawl ${entry.code}] playlist feed failed: ${err.message}`);
      }
    }
    const prior = previous?.countries[entry.code];
    if (prior?.valid && prior.tracks.length && deps.readRetainedTail) {
      const tail = await deps.readRetainedTail(entry.code);
      if (tail && (!tail.tracks.length || prior.tracks.length === EAGER_TRACK_COUNT)) {
        retained.set(entry.code, tail);
        countriesMap[entry.code] = structuredClone({
          ...prior,
          tracks: [...prior.tracks, ...tail.tracks],
        });
        continue;
      }
    }
    deps.signal?.throwIfAborted();
    attempted++;
    const {
      cc,
      country,
      lookups: countryLookups,
    } = await crawlCountry({
      signal: deps.signal,
      cc: entry.code,
      name: entry.name,
      fetchRss,
      lookupTracks,
      spotify,
    });
    lookups.requested += countryLookups.requested;
    lookups.resolved += countryLookups.resolved;

    if (!country.valid && prior?.valid && prior.tracks.length > 0) {
      const saved = await deps.readPreviousTail?.(cc);
      countriesMap[cc] = structuredClone(prior);
      if (saved) {
        retained.set(cc, saved);
        countriesMap[cc].tracks.push(...structuredClone(saved.tracks));
      }
      carriedCodes.push(cc);
      console.log(
        `[crawl ${cc}] crawl failed, carried forward last-good (${prior.tracks.length} tracks)`,
      );
      continue;
    }

    countriesMap[cc] = country;
    console.log(`[crawl ${cc}] ${country.tracks.length} tracks (valid=${country.valid})`);
  }

  console.log(`[crawl] songs: ${attempted} attempted, ${retained.size} reused`);
  const unavailable = carriedCodes.filter((code) => !retained.has(code));
  bakeSpread(countriesMap, !deps.readPreviousTail || !unavailable.length);
  bakeGem(countriesMap, unavailable);

  const playlistAxisRun = deps.playlistAxis
    ? await crawlPlaylistAxis({
        axis: deps.playlistAxis,
        signal: deps.signal,
        countries,
        retainedPlaylistCodes: deps.retainedPlaylistCodes,
        canReusePlaylist: deps.canReusePlaylist,
        countriesMap,
        feeds,
        previous,
        lookupTracks,
        lookups,
        now,
      })
    : { carried: [], invalid: [], contractBreak: null };
  const { carried: carriedPlaylistCodes, invalid: invalidPlaylistCodes } = playlistAxisRun;

  await publishSongsTails(
    countriesMap,
    carriedCodes,
    retained,
    deps.uploadSongsTail,
    now,
    deps.signal,
  );

  const commentary = deps.fetchCommentary ? await deps.fetchCommentary() : null;
  const publishedAt = now();
  const bakedCommentaryRows = bakeCommentary(
    countriesMap,
    commentary,
    deps.lang ?? DEFAULT_LANG,
    publishedAt,
  );

  const chartFile: ChartFile = {
    lastUpdated: publishedAt.toISOString(),
    countries: countriesMap,
  };

  deps.signal?.throwIfAborted();
  const { url, entrySize } = await uploadCharts(chartFile, unavailable);
  if (deps.uploadPrevious && previous) {
    await deps.uploadPrevious(previous);
  }
  console.log(`[crawl] uploaded → ${url}`);
  console.log(`[crawl] lookups: ${lookups.resolved}/${lookups.requested} ids resolved`);
  console.log(
    bakedCommentaryRows === null
      ? '[crawl] commentary: bake skipped'
      : `[crawl] commentary: ${bakedCommentaryRows} rows baked`,
  );
  await triggerRevalidate();

  // Cache and playlist failures must not delay fresh song charts.
  const postPublishFaults: PostPublishError[] = [];
  if (playlistAxisRun.contractBreak) {
    postPublishFaults.push(
      new PlaylistContractError(
        playlistAxisRun.contractBreak.pagesAttempted,
        playlistAxisRun.contractBreak.pageFailures,
      ),
    );
  }
  if (entrySize > DATA_CACHE_TARGET_SIZE) {
    postPublishFaults.push(new CacheHeadroomError(entrySize));
  }

  return {
    url,
    chartFile,
    bakedCommentaryRows,
    lookups,
    carriedCodes,
    carriedPlaylistCodes,
    invalidPlaylistCodes,
    postPublishFaults,
  };
}

interface PlaylistAxisRun {
  signal?: AbortSignal;
  axis: PlaylistAxisWiring;
  countries: readonly CountryEntry[];
  retainedPlaylistCodes?: ReadonlySet<string>;
  canReusePlaylist?: CrawlAllDeps['canReusePlaylist'];
  countriesMap: ChartFile['countries'];
  feeds: ReadonlyMap<string, ApplePlaylist[]>;
  previous: ChartFile | null;
  lookupTracks: BatchLookup;
  lookups: LookupTally;
  now: () => Date;
}

interface PlaylistAxisReport {
  carried: string[];
  invalid: string[];
  contractBreak: { pagesAttempted: number; pageFailures: number } | null;
}

async function retainedPlaylists(
  cc: string,
  selected: ApplePlaylist[],
  prior: Country | undefined,
  canReuse: PlaylistAxisRun['canReusePlaylist'],
): Promise<PlaylistAxisOutcome> {
  const saved = new Set(prior?.playlistsValid ? prior.playlists?.map((p) => p.id) : []);
  const candidates = await Promise.all(
    selected.map(async ({ id, name }) =>
      saved.has(id) || (await canReuse?.(cc, id)) ? { id, name } : undefined,
    ),
  );
  const playlists = candidates.filter((playlist) => playlist !== undefined);
  return {
    playlists: playlists.length ? playlists : undefined,
    playlistsValid: playlists.length > 0,
    carriedIds: [],
  };
}

async function crawlPlaylistAxis(run: PlaylistAxisRun): Promise<PlaylistAxisReport> {
  const { axis, countries, countriesMap, feeds, previous, now } = run;

  const spread = countPlaylistSpread(feeds);
  const carried: string[] = [];
  const invalid: string[] = [];
  let pagesAttempted = 0;
  let pageFailures = 0;

  for (const entry of countries) {
    run.signal?.throwIfAborted();
    const cc = entry.code;
    const prior = previous?.countries[cc];
    const feed = feeds.get(cc);
    const selected = feed && selectLocalPlaylists(feed, spread, feeds.size);
    const retained = run.retainedPlaylistCodes?.has(cc);
    let attempt: PlaylistAttempt | null = null;
    if (selected && !retained) {
      const result = await crawlCountryPlaylists(
        cc,
        selected,
        {
          signal: run.signal,
          fetchPlaylistPage: axis.fetchPlaylistPage,
          lookupTracks: run.lookupTracks,
        },
        now,
      );
      attempt = { selected, result };
      pagesAttempted += result.pagesAttempted;
      pageFailures += result.failedIds.length;
      run.lookups.requested += result.lookups.requested;
      run.lookups.resolved += result.lookups.resolved;
    }

    const outcome =
      retained && selected
        ? await retainedPlaylists(cc, selected, prior, run.canReusePlaylist)
        : resolvePlaylistAxis(cc, attempt, prior);
    const country = countriesMap[cc];
    if (retained && prior?.playlistsValid === undefined && !outcome.playlistsValid) {
      delete country.playlistsValid;
      delete country.playlists;
      continue;
    }
    if (outcome.carriedIds.length > 0) carried.push(cc);
    if (!outcome.playlistsValid) invalid.push(cc);

    country.playlistsValid = outcome.playlistsValid;
    if (outcome.playlists) country.playlists = outcome.playlists;
    else delete country.playlists;

    if (attempt) {
      for (const file of attempt.result.files) {
        run.signal?.throwIfAborted();
        await axis.uploadPlaylistFile(cc, file);
      }
    }
  }

  console.log(
    `[crawl] playlist axis: ${pagesAttempted - pageFailures}/${pagesAttempted} pages parsed, ${carried.length} countries carried, ${invalid.length} empty`,
  );

  return {
    carried,
    invalid,
    contractBreak: isContractBroken(pagesAttempted, pageFailures)
      ? { pagesAttempted, pageFailures }
      : null,
  };
}
