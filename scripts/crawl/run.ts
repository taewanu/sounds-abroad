import {
  ChartFileSchema,
  EAGER_TRACK_COUNT,
  type ChartFile,
  type Country,
  type Playlist,
  type PlaylistFile,
  type SongsTailFile,
  type Track,
  emptyCountry,
} from '../../src/lib/chart-schema';
import {
  DEFAULT_LANG,
  commentaryForTrack,
  isBakeable,
  type CommentaryStore,
} from '../../src/lib/commentary-store';
import type { CountryEntry } from '../../src/lib/countries';
import { selectGem } from '../../src/lib/select-gem';
import { spotifySearchUrl } from '../../src/lib/spotify-search-url';
import { trackKey } from '../../src/lib/track-identity';
import { ApplePlaylistsError, type ApplePlaylist } from './apple-playlists';
import { AppleRssError, type AppleRssTrack } from './apple-rss';
import {
  crawlCountryPlaylists,
  isContractBroken,
  type CountryPlaylistsResult,
} from './crawl-playlists';
import {
  DATA_CACHE_ENTRY_CAP,
  DATA_CACHE_TARGET_SIZE,
  dataCacheEntrySize,
} from './data-cache-entry';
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
  additions?: readonly CountryEntry[];
  countries: readonly CountryEntry[];
  fetchRss: (cc: string) => Promise<AppleRssTrack[]>;
  lookupTracks: BatchLookup;
  spotify?: SpotifyResolution;
  uploadCharts: (chartFile: ChartFile) => Promise<{ url: string; entrySize: number }>;
  uploadSongsTail: (file: SongsTailFile) => Promise<unknown>;
  triggerRevalidate: () => Promise<void>;
  // Resolve unavailable charts as null so a failed read cannot stop the crawl.
  fetchPrevious?: () => Promise<ChartFile | null>;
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

export async function crawlCountry(deps: CrawlCountryDeps): Promise<CrawlCountryResult> {
  const { cc, name, fetchRss, lookupTracks, spotify } = deps;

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
      if (commentary && isBakeable(commentary, now)) {
        track.commentary = commentary;
        bakedRows++;
      } else {
        delete track.commentary;
      }
    }
  }
  return store ? bakedRows : null;
}

// Write empty tails to clear stale rows, but keep the old tail for a carried chart.
async function publishSongsTails(
  countriesMap: ChartFile['countries'],
  carriedCodes: readonly string[],
  upload: CrawlAllDeps['uploadSongsTail'],
  now: () => Date,
  signal?: AbortSignal,
): Promise<void> {
  const carried = new Set(carriedCodes);
  for (const [code, country] of Object.entries(countriesMap)) {
    if (carried.has(code)) continue;
    const tail = country.tracks.slice(EAGER_TRACK_COUNT);
    countriesMap[code] = {
      ...country,
      tracks: country.tracks.slice(0, EAGER_TRACK_COUNT),
    };
    signal?.throwIfAborted();
    await upload({
      code,
      lastUpdated: now().toISOString(),
      tracks: tail,
    });
  }
}

export function bakeSpread(countries: ChartFile['countries']): void {
  const countryCountByKey = new Map<string, number>();
  for (const country of Object.values(countries)) {
    const keysInCountry = new Set(country.tracks.map(trackKey));
    for (const key of keysInCountry) {
      countryCountByKey.set(key, (countryCountByKey.get(key) ?? 0) + 1);
    }
  }

  for (const country of Object.values(countries)) {
    for (const track of country.tracks) {
      track.spread = countryCountByKey.get(trackKey(track));
    }
  }
}

// Carried charts lack tail rows, so their saved gem competes with the current eager rows.
export function bakeGem(countries: ChartFile['countries'], carriedCodes: readonly string[]): void {
  const carried = new Set(carriedCodes);
  for (const [code, country] of Object.entries(countries)) {
    const earlier = carried.has(code) ? country.localGem : undefined;
    const gem = selectGem(earlier ? [...country.tracks, earlier] : country.tracks)?.gem;
    const baked = { ...country };
    delete baked.localGem;
    if (gem && gem.rank > EAGER_TRACK_COUNT) baked.localGem = { ...gem };
    countries[code] = baked;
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

function expansionFits(
  countries: ChartFile['countries'],
  carried: readonly string[],
  feeds: ReadonlyMap<string, ApplePlaylist[]>,
  previous: ChartFile | null,
  commentary: CommentaryStore | null,
  lang: string,
  now: Date,
): boolean {
  const preview = structuredClone(countries);
  bakeSpread(preview);
  bakeGem(preview, carried);
  const spread = countPlaylistSpread(feeds);
  const markets = Object.keys(preview).length;
  for (const [code, country] of Object.entries(preview)) {
    country.tracks = country.tracks.slice(0, EAGER_TRACK_COUNT);
    const prior = previous?.countries[code]?.playlists ?? [];
    const feed = feeds.get(code);
    country.playlistsValid = false;
    const selected = feed
      ? selectLocalPlaylists(feed, spread, markets).map(({ id, name }) => {
          // A failed page can retain an older, longer title under the same ID.
          const old = prior.find((p) => p.id === id);
          return old &&
            Buffer.byteLength(JSON.stringify(old.name)) > Buffer.byteLength(JSON.stringify(name))
            ? old
            : { id, name };
        })
      : prior;
    const retained = country.playlists ?? [];
    country.playlists =
      Buffer.byteLength(JSON.stringify(retained)) > Buffer.byteLength(JSON.stringify(selected))
        ? retained
        : selected;
  }
  bakeCommentary(preview, commentary, lang, now);
  const chart = { countries: preview, lastUpdated: now.toISOString() };
  return (
    ChartFileSchema.safeParse(chart).success &&
    dataCacheEntrySize(JSON.stringify(chart)) <= DATA_CACHE_TARGET_SIZE
  );
}

export async function crawlAll(deps: CrawlAllDeps): Promise<CrawlAllResult> {
  const { fetchRss, lookupTracks, spotify, uploadCharts, triggerRevalidate } = deps;
  const additions = new Set(deps.additions?.map((c) => c.code));
  const countries = [...deps.countries, ...(deps.additions ?? [])];
  const now = deps.now ?? (() => new Date());

  console.log(`[crawl] starting all-countries crawl (${countries.length} countries)...`);

  const previous = deps.fetchPrevious ? await deps.fetchPrevious() : null;

  const countriesMap: ChartFile['countries'] = {};
  const carriedCodes: string[] = [];
  const lookups: LookupTally = { requested: 0, resolved: 0 };
  const feeds = new Map<string, ApplePlaylist[]>();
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

    deps.signal?.throwIfAborted();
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

    if (additions.has(cc) && !country.valid) {
      feeds.delete(cc);
      console.warn(`[crawl ${cc}] deferring new market without a playable chart`);
      continue;
    }
    const prior = previous?.countries[cc];
    if (!country.valid && prior?.valid && prior.tracks.length > 0) {
      // Recomputing spread and commentary must leave the outgoing snapshot intact.
      countriesMap[cc] = structuredClone(prior);
      carriedCodes.push(cc);
      console.log(
        `[crawl ${cc}] crawl failed, carried forward last-good (${prior.tracks.length} tracks)`,
      );
      continue;
    }

    countriesMap[cc] = country;
    console.log(`[crawl ${cc}] ${country.tracks.length} tracks (valid=${country.valid})`);
  }

  let commentaryRead: Promise<CommentaryStore | null> | undefined;
  const readCommentary = () =>
    (commentaryRead ??= deps.fetchCommentary?.() ?? Promise.resolve(null));
  if (
    additions.size &&
    !expansionFits(
      countriesMap,
      carriedCodes,
      feeds,
      previous,
      await readCommentary(),
      deps.lang ?? DEFAULT_LANG,
      now(),
    )
  ) {
    console.warn('[crawl] deferring expansion to keep the published chart within budget');
    for (const code of additions) {
      delete countriesMap[code];
      feeds.delete(code);
    }
  }

  // Compute spread before splitting so deep tracks count across countries.
  bakeSpread(countriesMap);
  bakeGem(countriesMap, carriedCodes);

  const playlistAxisRun = deps.playlistAxis
    ? await crawlPlaylistAxis({
        axis: deps.playlistAxis,
        signal: deps.signal,
        countries: countries.filter((c) => Object.hasOwn(countriesMap, c.code)),
        countriesMap,
        feeds,
        previous,
        lookupTracks,
        lookups,
        now,
      })
    : { carried: [], invalid: [], contractBreak: null };
  const { carried: carriedPlaylistCodes, invalid: invalidPlaylistCodes } = playlistAxisRun;

  await publishSongsTails(countriesMap, carriedCodes, deps.uploadSongsTail, now, deps.signal);

  const commentary = await readCommentary();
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

  // Once the history write starts, finish publishing so the two snapshots stay distinct.
  deps.signal?.throwIfAborted();
  if (deps.uploadPrevious && previous) {
    await deps.uploadPrevious(previous);
  }

  const { url, entrySize } = await uploadCharts(chartFile);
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
    const feed = feeds.get(cc);

    let attempt: PlaylistAttempt | null = null;
    if (feed) {
      const selected = selectLocalPlaylists(feed, spread, countries.length);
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

    const outcome = resolvePlaylistAxis(cc, attempt, previous?.countries[cc]);
    if (outcome.carriedIds.length > 0) carried.push(cc);
    if (!outcome.playlistsValid) invalid.push(cc);

    const country = { ...countriesMap[cc] };
    country.playlistsValid = outcome.playlistsValid;
    if (outcome.playlists) country.playlists = outcome.playlists;
    countriesMap[cc] = country;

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
