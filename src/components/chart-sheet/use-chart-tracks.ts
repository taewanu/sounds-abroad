'use client';

import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { track as trackEvent } from '@/lib/analytics';
import { CHART_PUBLISHED_AT } from '@/lib/api-response';
import { SONGS_CHART, isPlaylistRef, type ChartRef } from '@/lib/chart-ref';
import type { ChartTrack, Country } from '@/lib/chart-schema';
import { PlaylistFileSchema, SongsTailFileSchema } from '@/lib/chart-schema';
import type { PublishedCommentary } from '@/lib/commentary-store';

export interface ChartTracksState {
  /** The songs chart beyond the eager rows, once read. */
  tail: ChartTrack[] | null;
  /** True while the deeper rows are being read. */
  tailPending: boolean;
  /** True when the deeper rows would not load. */
  tailFailed: boolean;
  /** Asks for the deeper rows, once per country per session. */
  readTail: () => void;
  /** Any country's deeper rows once read, else null. */
  peekTail: (countryCode: string) => ChartTrack[] | null;
  /** A country's deeper rows once its read settles, or null where they would not load. */
  awaitTail: (countryCode: string) => Promise<ChartTrack[] | null>;
  /** The chart whose tracks are on screen. Never a chart still in flight. */
  ref: ChartRef;
  tracks: ChartTrack[];
  /** The chart the listener asked for, while it differs from the one shown. */
  pending: ChartRef | null;
  /** Charts whose track list would not load, so they stop offering themselves. */
  failed: ReadonlySet<ChartRef>;
  open: (next: ChartRef) => void;
  /** A country's playlist chart's tracks once they have been read, else null. */
  peek: (countryCode: string, id: string) => ChartTrack[] | null;
  /** Reads a country's playlist chart's tracks, from the session cache where it can. */
  read: (countryCode: string, id: string) => Promise<ChartTrack[]>;
}

/**
 * How long the browser waits on the app's own route. Longer than the hop it
 * covers would need, so the upstream failure surfaces as itself rather than as
 * a timeout raced against the server's own bound.
 */
const READ_TIMEOUT_MS = 15_000;

const NO_READ_AHEAD: readonly string[] = [];

/**
 * How long a landed background read waits for its neighbours before taking the
 * screen. A read-ahead asks for a run of countries at once, and one commit each
 * would repaint every consumer of this hook that many times. Long enough to
 * collect a run of them, short enough that a country reached mid-read still
 * fills promptly.
 */
const READ_AHEAD_FLUSH_MS = 80;

async function readSongsTail(
  countryCode: string,
  cards?: PublishedCommentary,
): Promise<ChartTrack[]> {
  const res = await fetch(`/api/songs/${encodeURIComponent(countryCode)}`, {
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  // The route answers 404 for a chart that was never published deeper, which is
  // an answer rather than a failure: the chart ends where the payload does.
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`songs tail ${countryCode}: ${res.status}`);
  const { tracks } = SongsTailFileSchema.parse(await res.json());
  if (cards && res.headers.get(CHART_PUBLISHED_AT) === cards.publishedAt) {
    for (const track of tracks) {
      const card = cards.get(track.artist, track.name);
      if (card && !track.commentary) track.commentary = card;
    }
  }
  return tracks;
}

async function readPlaylistTracks(countryCode: string, id: string): Promise<ChartTrack[]> {
  const res = await fetch(
    `/api/playlist/${encodeURIComponent(id)}/${encodeURIComponent(countryCode)}`,
    { signal: AbortSignal.timeout(READ_TIMEOUT_MS) },
  );
  if (!res.ok) throw new Error(`playlist ${countryCode}/${id}: ${res.status}`);
  return PlaylistFileSchema.parse(await res.json()).tracks;
}

function playlistKey(countryCode: string, id: string): string {
  return `${countryCode}/${id}`;
}

/**
 * Holds which of a country's charts is on screen and fetches the rest on
 * demand.
 *
 * The songs chart is already in the payload, so opening it is synchronous;
 * a playlist chart costs one read, which browsing itself never pays
 * (ADR-0016). Track lists already read are kept for the session, so returning
 * to a chart is free.
 */
export function useChartTracks(
  countryCode: string,
  country: Country,
  /** The chart the URL asked for on arrival, opened once. */
  initialChart: ChartRef = SONGS_CHART,
  /** Countries whose deeper rows to read in the background, each once per mount. */
  readAhead: readonly string[] = NO_READ_AHEAD,
  cards?: PublishedCommentary,
): ChartTracksState {
  const [ref, setRef] = useState<ChartRef>(SONGS_CHART);
  const [pending, setPending] = useState<ChartRef | null>(
    initialChart === SONGS_CHART ? null : initialChart,
  );
  const [failed, setFailed] = useState<ReadonlySet<ChartRef>>(new Set());
  const [tracks, setTracks] = useState<ChartTrack[]>(country.tracks);
  // The rows past the eager ones, by country, kept for the session the same way
  // playlist track lists are: playback follows the track rather than the screen,
  // so a chart left behind has to stay whole for the next step taken in it.
  // Keyed by country, so a read landing late fills the country it was asked for
  // rather than being discarded as stale.
  const [tails, setTails] = useState<Record<string, ChartTrack[]>>({});
  const [tailReading, setTailReading] = useState<Record<string, boolean>>({});
  const [tailFailures, setTailFailures] = useState<Record<string, boolean>>({});

  const tail = tails[countryCode] ?? null;
  const tailPending = tailReading[countryCode] === true;
  const tailFailed = tailFailures[countryCode] === true;

  // Which read is still wanted. Tapping a second chart before the first lands
  // must not let the first overwrite the list the listener has moved on from.
  // A token rather than an AbortController because an abandoned read still
  // fills the cache, so tapping back to it is instant instead of paying twice.
  const latestRequest = useRef(0);

  // A new country opens on its songs chart: a playlist belongs to exactly one
  // country, so nothing about the old selection survives the move (ADR-0017).
  // Adjusted during render rather than in an effect, so the new country's chart
  // paints in the same pass instead of flashing the previous one.
  const [shownCountry, setShownCountry] = useState(countryCode);
  if (shownCountry !== countryCode) {
    setShownCountry(countryCode);
    setRef(SONGS_CHART);
    setTracks(country.tracks);
    setPending(null);
    setFailed(new Set());
  }

  // Session cache, keyed by country and playlist id, since storefronts sharing an
  // id each serve their own list (ADR-0027). A ref rather than state: reading it
  // never needs to paint, and a Map in state would re-render every consumer on
  // each insert.
  const cache = useRef(new Map<string, ChartTrack[]>());

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The country as of the last committed render, for the resolve path to read.
  // A ref because a read settles long after the render it began in, and its
  // closure holds the country it was asked for, not the one now on screen.
  // Synced in a layout effect rather than a passive one: passive effects flush
  // after the browser is free to run other work, which would leave a window
  // where a read landing just after the country changed still read as wanted.
  const shownCountryRef = useRef(countryCode);
  useLayoutEffect(() => {
    if (shownCountryRef.current !== countryCode) {
      latestRequest.current += 1;
      shownCountryRef.current = countryCode;
    }
  }, [countryCode]);

  // A read is stale once the listener has asked for another chart, left the
  // country it was asked for, or left the screen. The country matters because a
  // playlist belongs to exactly one, so a read landing after the globe moved
  // would put a chart this country does not carry on screen.
  const isStale = useCallback(
    (token: number, askedIn: string) =>
      !mounted.current || token !== latestRequest.current || askedIn !== shownCountryRef.current,
    [],
  );

  const peek = useCallback(
    (code: string, id: string) => cache.current.get(playlistKey(code, id)) ?? null,
    [],
  );

  // The one read path, so a chart opened for display and one reached by
  // playback share both the fetch and the session cache.
  const read = useCallback(async (code: string, id: string) => {
    const key = playlistKey(code, id);
    const cached = cache.current.get(key);
    if (cached) return cached;
    const fetched = await readPlaylistTracks(code, id);
    cache.current.set(key, fetched);
    return fetched;
  }, []);

  // Whether the axis is used at all, which is the evidence its daily crawl cost
  // is judged against. Reported on the ask rather than on the render, so a
  // chart the listener moved off before it landed still counts as asked for.
  const report = useCallback(
    (chart: ChartRef, loaded: boolean, cached: boolean) => {
      trackEvent('chart_opened', {
        country: countryCode,
        chart: isPlaylistRef(chart) ? 'playlist' : 'songs',
        loaded,
        cached,
      });
    },
    [countryCode],
  );

  const commit = useCallback(
    (next: ChartRef, token: number, askedIn: string) => {
      read(askedIn, next)
        .then((fetched) => {
          report(next, true, false);
          if (isStale(token, askedIn)) return;
          setPending(null);
          setRef(next);
          setTracks(fetched);
        })
        .catch(() => {
          report(next, false, false);
          if (isStale(token, askedIn)) return;
          setPending(null);
          setFailed((prev) => new Set(prev).add(next));
        });
    },
    [isStale, read, report],
  );

  const open = useCallback(
    (next: ChartRef) => {
      // Already where the listener is headed. The shown chart counts only while
      // nothing is in flight: asking for it then abandons the read, as asking for
      // any other chart does.
      if (next === (pending ?? ref)) return;
      const token = ++latestRequest.current;

      if (next === SONGS_CHART) {
        report(SONGS_CHART, true, true);
        setPending(null);
        setRef(SONGS_CHART);
        setTracks(country.tracks);
        return;
      }

      const cached = cache.current.get(playlistKey(countryCode, next));
      if (cached) {
        report(next, true, true);
        setPending(null);
        setRef(next);
        setTracks(cached);
        return;
      }

      setPending(next);
      commit(next, token, countryCode);
    },
    [ref, pending, country.tracks, countryCode, commit, report],
  );

  // The chart a link named is already pending on the first render, seeded above,
  // so this only starts its read. Nothing is set synchronously here: commit
  // touches state only once the read has settled.
  const startedFromUrl = useRef(false);
  useEffect(() => {
    if (startedFromUrl.current) return;
    startedFromUrl.current = true;
    if (initialChart !== SONGS_CHART) {
      commit(initialChart, ++latestRequest.current, countryCode);
    }
  }, [initialChart, countryCode, commit]);

  // Landed background reads waiting to take the screen together. A ref because
  // collecting them must not paint; only the flush below does.
  const inbox = useRef<Record<string, ChartTrack[]>>({});
  const flushing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushSoon = useCallback(() => {
    if (flushing.current !== null) return;
    flushing.current = setTimeout(() => {
      flushing.current = null;
      const landed = inbox.current;
      inbox.current = {};
      if (!mounted.current || Object.keys(landed).length === 0) return;
      // A read the listener waited for wins over one read ahead for them: it
      // answered the country they are looking at, and both carry the same rows.
      // Non-urgent, so a spin in flight keeps its frames (ADR-0011). Pending
      // clears in the same commit, so no frame shows a country as read and empty.
      const settled = Object.fromEntries(Object.keys(landed).map((code) => [code, false]));
      startTransition(() => {
        setTails((read) => ({ ...landed, ...read }));
        setTailReading((reading) => ({ ...reading, ...settled }));
      });
    }, READ_AHEAD_FLUSH_MS);
  }, []);

  // Every read asked for while mounted, by country, settling to its rows or to
  // null where they would not load. A failed read is not retried.
  const tailReads = useRef(new Map<string, Promise<ChartTrack[] | null>>());

  // Starts the reads not yet asked for and marks them pending, so the sheet's
  // own ask for a country already in flight still shows it waiting. Each read
  // lands through `land` while the screen is still mounted.
  const askTails = useCallback(
    (codes: readonly string[], land: (code: string, rows: ChartTrack[]) => void) => {
      const fresh = codes.filter((code) => !tailReads.current.has(code));
      if (fresh.length === 0) return;
      setTailReading((reading) => ({
        ...reading,
        ...Object.fromEntries(fresh.map((code) => [code, true])),
      }));
      for (const code of fresh) {
        const read = readSongsTail(code, cards).then(
          (rows) => {
            if (mounted.current) land(code, rows);
            return rows;
          },
          () => {
            if (mounted.current) {
              setTailReading((reading) => ({ ...reading, [code]: false }));
              setTailFailures((failed) => ({ ...failed, [code]: true }));
            }
            return null;
          },
        );
        tailReads.current.set(code, read);
      }
    },
    [cards],
  );

  // Asked for by reading that far, so landing on a country still costs no round
  // trip. Lands at once when this ask starts the read.
  const readTail = useCallback(() => {
    askTails([countryCode], (code, rows) => {
      setTailReading((reading) => ({ ...reading, [code]: false }));
      setTails((read) => ({ ...read, [code]: rows }));
    });
  }, [askTails, countryCode]);

  // Reads ahead the rows a step or a roll decides on before anything shows
  // them. Per country rather than one bundle: a country that fails to read
  // leaves the others whole, and the files are already published this way.
  const readTailsAhead = useCallback(
    (codes: readonly string[]) => {
      askTails(codes, (code, rows) => {
        inbox.current[code] = rows;
        flushSoon();
      });
    },
    [askTails, flushSoon],
  );

  useEffect(() => {
    readTailsAhead(readAhead);
  }, [readTailsAhead, readAhead]);

  const awaitTail = useCallback(
    (code: string) => {
      readTailsAhead([code]);
      // Present once any ask for this code has run, so the fallback only
      // satisfies Map.get's type.
      return tailReads.current.get(code) ?? Promise.resolve(null);
    },
    [readTailsAhead],
  );

  const peekTail = useCallback((code: string) => tails[code] ?? null, [tails]);

  return {
    ref,
    tracks,
    pending,
    failed,
    open,
    peek,
    read,
    tail,
    tailPending,
    tailFailed,
    readTail,
    peekTail,
    awaitTail,
  };
}
