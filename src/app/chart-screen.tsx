'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { ChartSheet, type SnapState } from '@/components/chart-sheet/sheet';
import { useChartTracks } from '@/components/chart-sheet/use-chart-tracks';
import { EdgeChevrons } from '@/components/globe/edge-chevrons';
import { markUsed } from '@/components/globe/edge-hint-record';
import { MotionPreview } from '@/components/globe/motion-preview';
import { SkipFlash } from '@/components/globe/skip-flash';
import { MiniPlayer } from '@/components/mini-player';
import { TourHost } from '@/components/tour/tour-host';
import { markLearned } from '@/components/tour/tour-record-store';
import { findAdjacentPlayable } from '@/lib/adjacent-playable';
import { track as trackEvent } from '@/lib/analytics';
import {
  DEFAULT_CHART_MODE,
  isOnlyHere,
  songsChartRows,
  withPlaying,
  type ChartMode,
} from '@/lib/chart-mode';
import { isPlaylistRef, SONGS_CHART, type ChartRef } from '@/lib/chart-ref';
import { emptyCountry, type ChartFile, type ChartTrack, type Country } from '@/lib/chart-schema';
import {
  CHART_PARAM,
  chartFromUrl,
  chartPath,
  countryCodeFromPath,
  countryPath,
  MODE_PARAM,
  modeFromUrl,
} from '@/lib/chart-url';
import { publishedCommentary } from '@/lib/commentary-store';
import { countryByCode } from '@/lib/country-code';
import {
  backRollTarget,
  firstPlayable,
  landingTrack,
  planChartContinuation,
  planRoll,
  playlistsAfter,
  recordAfterSelection,
  type RollRecord,
  type SeatOf,
} from '@/lib/end-of-chart-roll';
import { codesWithTracks, pickShuffleCountry } from '@/lib/fairness-draw';
import { type GlobeChartState, globeChartStore, useGlobeChart } from '@/lib/globe-chart-store';
import { pickLandingCountry } from '@/lib/landing-code';
import { setSkipHandlers } from '@/lib/media-session';
import { shuffleSeat, shuffleSeatMode } from '@/lib/shuffle-seat';
import { sameTrack } from '@/lib/track-identity';
import {
  AudioStoreProvider,
  useAudioStore,
  useAudioStoreApi,
} from '@/providers/audio-store-provider';

function validateUrlCode(raw: string | null, countries: ChartFile['countries']): string | null {
  if (raw === null) return null;
  const lower = raw.toLowerCase();
  return Object.hasOwn(countries, lower) || countryByCode(lower) ? lower : null;
}

export interface ChartScreenProps {
  charts: ChartFile;
}

// Whether a songs-chart track ranks below every row the payload carries for its
// country, which makes it a row of the tail.
function pastEagerRows(country: Country | undefined, rank: number): boolean {
  const last = country?.tracks.at(-1);
  return last !== undefined && rank > last.rank;
}

const emptySubscribe = () => () => {};
const serverLandingSnapshot = () => null;

// The landing roll must happen once per visit and only in the browser: rolling
// during prerender would bake one pick into the cached HTML for every visitor.
function createLandingSnapshot(countries: ChartFile['countries']) {
  let rolled: string | null = null;
  return () => (rolled ??= pickLandingCountry(countries));
}

export function ChartScreen({ charts }: ChartScreenProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawCc = searchParams.get('cc');
  const rawChart = searchParams.get(CHART_PARAM);
  const rawMode = searchParams.get(MODE_PARAM);
  // An explicit ?cc= outranks the path segment: legacy links carry the query,
  // and honouring it keeps them landing where they point even when they reach
  // the client unredirected; the canonical writer then relabels to the path.
  const pathCode = countryCodeFromPath(pathname);
  const urlCode =
    validateUrlCode(rawCc, charts.countries) ?? validateUrlCode(pathCode, charts.countries);
  const pending = urlCode && !charts.countries[urlCode] ? countryByCode(urlCode) : undefined;
  const [clientLandingSnapshot] = useState(() => createLandingSnapshot(charts.countries));
  const landingCode = useSyncExternalStore(
    emptySubscribe,
    clientLandingSnapshot,
    serverLandingSnapshot,
  );
  const countryCode = urlCode ?? landingCode;
  const pendingCountry = useMemo(() => (pending ? emptyCountry(pending.name) : null), [pending]);

  // Publish the resolved country to the globe. The globe is a layout backdrop,
  // so its own URL hooks never see a client-side country change; this page
  // child does, and forwards it across the globe-chart store.
  useEffect(() => {
    globeChartStore.getState().setSelectedCountry(countryCode);
  }, [countryCode]);

  // The globe shuffles songs; the country picker can also open a playlist
  // where no songs are available. Neither layout control sees the chart file.
  useEffect(() => {
    const { setDrawableCodes, setPickerCharts } = globeChartStore.getState();
    const songsCodes = codesWithTracks(charts.countries);
    setDrawableCodes(songsCodes);
    const pickerCharts = new Map(songsCodes.map((code) => [code, SONGS_CHART]));
    for (const [code, country] of Object.entries(charts.countries)) {
      const playlist = country.playlists?.[0];
      if (playlist && !pickerCharts.has(code)) pickerCharts.set(code, playlist.id);
    }
    setPickerCharts(pickerCharts);
  }, [charts.countries]);

  const motionLink =
    searchParams.get('motion') === '1' &&
    !rawMode &&
    !rawChart &&
    !rawCc &&
    pathCode !== null &&
    pathCode === countryCode;
  const [preview, setPreview] = useState(motionLink);
  if (preview && !motionLink) setPreview(false);
  if (countryCode === null) return null;
  const country = pendingCountry ?? charts.countries[countryCode];
  const urlChart = chartFromUrl(rawChart, country);
  // What the URL would have to carry to already name this chart, so the
  // canonical check fails for a bare `/`, an invalid code, a leftover ?cc=
  // query, or a chart parameter this country does not carry.
  const urlChartParam = isPlaylistRef(urlChart) ? urlChart : null;
  const urlMode = modeFromUrl(rawMode);
  // What the URL would have to carry to already name this mode: the default is
  // left unspelled, the same way the songs chart is, so a bare path stays
  // canonical.
  const urlModeParam = urlMode === DEFAULT_CHART_MODE ? null : urlMode;

  return (
    <AudioStoreProvider>
      <ChartScreenInner
        preview={preview && motionLink}
        country={country}
        countryCode={countryCode}
        charts={charts}
        urlChart={urlChart}
        urlMode={urlMode}
        urlIsCanonical={
          rawCc === null &&
          pathname === countryPath(countryCode) &&
          rawChart === urlChartParam &&
          rawMode === urlModeParam
        }
      />
    </AudioStoreProvider>
  );
}

function ChartScreenInner({
  preview,
  country,
  countryCode,
  charts,
  urlChart,
  urlMode,
  urlIsCanonical,
}: {
  country: Country;
  countryCode: string;
  charts: ChartFile;
  urlChart: ChartRef;
  urlMode: ChartMode;
  urlIsCanonical: boolean;
  preview: boolean;
}) {
  // Which question the songs chart is answering. Held here, not in the sheet,
  // because next and prev step against the same rows the screen shows: were the
  // list and the step walk to read different modes, a step could land on a row
  // the mode has filtered off screen. Set from the URL on every arrival so a
  // shared link or a reload reads in the mode it names, then carried in the URL
  // alongside the chart so switching it neither navigates nor refetches the
  // eager payload.
  const [mode, setMode] = useState<ChartMode>(urlMode);
  // Follows the mode on screen while the listener is looking at the playing
  // chart, and holds where they left it once they are not.
  const currentMode = useAudioStore((s) => s.currentMode);

  // The deeper rows a roll reads ahead: only countries whose eager rows hold no
  // seat, since those rows lead the chart. A step reads its own country's rows
  // when it leaves the eager ones.
  const rollMode = currentMode ?? mode;
  const tailsAhead = useMemo(
    () =>
      Object.keys(charts.countries).filter(
        (code) => landingTrack(charts.countries[code], rollMode, null) === null,
      ),
    [charts.countries, rollMode],
  );

  const cards = useMemo(() => publishedCommentary(charts), [charts]);
  const chart = useChartTracks(countryCode, country, urlChart, tailsAhead, cards);

  // Keeps the URL naming what is on screen, so a chart can be linked to and a
  // reload restores one. replaceState relabels without navigating, so switching
  // charts costs no refetch. Written here rather than beside the country alone,
  // because a bare country-path write would drop the chart the listener is
  // reading.
  const chartRef = chart.ref;
  // The chart the sheet has selected, which a read in flight already is: the
  // URL names it from the moment it is asked for, so a mode switched while it
  // is read lands beside it.
  const chartShown = chart.pending ?? chartRef;
  const urlNames = chartPath(countryCode, urlChart, urlMode);
  // What the URL already says. A ref, not the search params, because
  // replaceState leaves those stale, so after the first write they would keep
  // reporting the arrival query.
  const urlSays = useRef<string | null>(urlIsCanonical ? urlNames : null);
  // Whether the screen has caught up with the URL's last arrival, which it does
  // one render after arriving. Until then a write would relabel the URL to what
  // the screen is leaving.
  const arrivalSettled = useRef(false);
  // An arrival is any URL this screen's writer did not write: the first load,
  // a landing, a roll, the mini-player's return, or the browser's back and
  // forward. Each opens the chart and mode it names, as the first load does,
  // because a URL change never remounts this screen.
  const arrive = useEffectEvent(() => {
    urlSays.current = urlIsCanonical ? urlNames : null;
    arrivalSettled.current = false;
    chart.open(urlChart);
    setMode(urlMode);
  });
  useEffect(() => {
    if (urlNames !== urlSays.current) arrive();
  }, [urlNames]);
  useEffect(() => {
    if (!arrivalSettled.current) {
      if (chartShown !== urlChart || mode !== urlMode) return;
      arrivalSettled.current = true;
    }
    const want = chartPath(countryCode, chartShown, mode);
    if (urlSays.current === want) return;
    urlSays.current = want;
    window.history.replaceState(null, '', want);
  }, [urlChart, urlMode, chartShown, countryCode, mode]);
  const { peek: peekChart, read: readChart, open: openChart, peekTail, awaitTail } = chart;

  // The rows next and prev walk, assembled the same way the sheet lists them so
  // stepping reaches every row a listener can see and no row they cannot.
  // Located by country and chart together, the country being browsed need not be
  // the one playing. `current` is put back where the mode filtered it away.
  const tracksOf = useCallback(
    (code: string, ref: ChartRef, current: ChartTrack | null = null): ChartTrack[] | null => {
      if (isPlaylistRef(ref)) return peekChart(code, ref);
      const eager = charts.countries[code]?.tracks ?? null;
      if (eager === null) return null;
      const tail = peekTail(code);
      // A track from past the eager rows has no neighbours until the tail is
      // read: the eager rows alone would step from it to the last of them.
      if (
        current !== null &&
        pastEagerRows(charts.countries[code], current.rank) &&
        tail === null
      ) {
        return null;
      }
      // The reading playback was started in, not the one on screen: the two part
      // company the moment the listener browses elsewhere, and what they are
      // hearing should not be re-ordered by what they are looking at. Falls back
      // to the mode on screen before anything has played.
      return withPlaying(songsChartRows(currentMode ?? mode, eager, tail), current);
    },
    [charts.countries, peekChart, peekTail, currentMode, mode],
  );

  // What a country offers a roll in one mode. Curried on the mode because a
  // step reads the mode playback carries while a render reads the one on
  // screen, and the two part company whenever the listener browses elsewhere.
  const seatIn = useCallback(
    (asked: ChartMode): SeatOf =>
      (code) =>
        landingTrack(charts.countries[code], asked, peekTail(code)),
    [charts.countries, peekTail],
  );

  // What is on screen, for the deferred half of a continuation to read at the
  // moment it commits rather than at the moment it started.
  const onScreenRef = useRef({ countryCode, chartRef: chart.ref });
  useEffect(() => {
    onScreenRef.current = { countryCode, chartRef: chart.ref };
  }, [countryCode, chart.ref]);
  // The sheet's open as of the last commit, for the same deferred half: an open
  // captured when the continuation began reads the cache of whichever country
  // was on screen then, not the one the continuation lands in.
  const openChartRef = useRef(openChart);
  useEffect(() => {
    openChartRef.current = openChart;
  }, [openChart]);
  const waiting = country.tracks.length === 0 && !country.playlists?.length;
  const [snap, setSnap] = useState<SnapState>('peek');
  const [scrollSignal, setScrollSignal] = useState(0);
  const focusNonce = useRef(0);
  const [focusIntent, setFocusIntent] = useState<{
    track: ChartTrack;
    mode: ChartMode;
    nonce: number;
  } | null>(null);
  const [skipFlash, setSkipFlash] = useState<{
    dir: 1 | -1;
    nonce: number;
  } | null>(null);
  // One counter for every skip cue (roll, continuation, back-roll): two counters
  // could collide on a nonce and swallow a flash, since SkipFlash replays only
  // on a nonce it hasn't seen.
  const flashNonceRef = useRef(0);
  const flashSkip = useCallback((dir: 1 | -1) => {
    flashNonceRef.current += 1;
    setSkipFlash({ dir, nonce: flashNonceRef.current });
  }, []);
  // The pending back-roll origin, or null when prev keeps its end-of-chart
  // clamp. State, not a ref: it drives the prev button's enabled state.
  const [rollRecord, setRollRecord] = useState<RollRecord | null>(null);
  const settleSignal = useGlobeChart((s) => s.settleSignal);
  const currentTrack = useAudioStore((s) => s.currentTrack);
  if (focusIntent && focusIntent.track !== currentTrack) setFocusIntent(null);
  const currentCountryCode = useAudioStore((s) => s.currentCountryCode);
  const currentChartRef = useAudioStore((s) => s.currentChartRef);

  const setCurrentMode = useAudioStore((s) => s.setCurrentMode);
  const viewingPlayingChart = currentCountryCode === countryCode && currentChartRef === chart.ref;
  useEffect(() => {
    if (viewingPlayingChart && currentMode !== mode) setCurrentMode(mode);
  }, [viewingPlayingChart, currentMode, mode, setCurrentMode]);
  const lastStep = useAudioStore((s) => s.lastStep);
  const hasCurrentTrack = currentTrack !== null;
  const currentTrackRank = currentTrack?.rank ?? null;
  // Playback reaches past the eager rows without the listener reading that far
  // whenever it starts on a gem from there, so the tail is read for it then,
  // giving next and prev the rows around it.
  useEffect(() => {
    if (currentChartRef !== SONGS_CHART || currentCountryCode === null) return;
    if (currentTrackRank === null) return;
    if (pastEagerRows(charts.countries[currentCountryCode], currentTrackRank)) {
      void awaitTail(currentCountryCode);
    }
  }, [charts.countries, currentChartRef, currentCountryCode, currentTrackRank, awaitTail]);
  const audioStore = useAudioStoreApi();

  // The mode a step stamps onto where it lands. From a ref because a step fires
  // long after the render that formed its handler.
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  const heardIn = useCallback(
    (): ChartMode => audioStore.getState().currentMode ?? modeRef.current,
    [audioStore],
  );

  useEffect(() => {
    if (preview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest(
            "button, a[href], [role='button'], [role='menuitem'], [role='switch'], [role='checkbox']",
          ))
      ) {
        return;
      }
      const { currentTrack, toggle } = audioStore.getState();
      if (currentTrack !== null) {
        e.preventDefault();
        toggle(currentTrack);
        return;
      }
      // Nothing loaded yet: start the chart on screen from its top, as a press
      // on its first playable row would.
      const top = firstPlayable(tracksOf(countryCode, chart.ref) ?? []);
      if (top === null) return;
      e.preventDefault();
      toggle(top, { countryCode, chartRef: chart.ref, mode }, 'space_key');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [audioStore, tracksOf, countryCode, chart.ref, mode, preview]);

  // Hidden sheet has no on-screen affordance; the next pointerdown anywhere
  // restores it.
  useEffect(() => {
    if (snap !== 'hidden') return;
    const handler = () => setSnap('peek');
    window.addEventListener('pointerdown', handler, { once: true });
    return () => window.removeEventListener('pointerdown', handler);
  }, [snap]);

  // full = read mode: tell the globe to suspend its spin so a leftover fling
  // can't settle a new country while the chart covers it.
  useEffect(() => {
    globeChartStore.getState().setReadMode(!waiting && snap === 'full');
  }, [snap, waiting]);

  // Release read mode if the chart unmounts (e.g. a route change) while at full,
  // so the globe in the layout isn't left suspended with no sheet over it.
  useEffect(() => {
    return () => globeChartStore.getState().setReadMode(false);
  }, []);

  // A globe landing resurfaces the result: raise a dismissed sheet to peek.
  // Ref-gated so only an actual settle (a bumped signal) triggers it, never a
  // dep-only re-run, and so the mount value never force-raises. An end-of-chart
  // roll arms suppressResurfaceRef first, so its own settle continues playback
  // without reopening a sheet the listener closed.
  const prevSettleRef = useRef(settleSignal);
  const suppressResurfaceRef = useRef(false);
  useEffect(() => {
    if (settleSignal === prevSettleRef.current) return;
    prevSettleRef.current = settleSignal;
    if (suppressResurfaceRef.current) {
      suppressResurfaceRef.current = false;
      return;
    }
    setSnap((s) => (s === 'hidden' || s === 'closed' ? 'peek' : s));
  }, [settleSignal]);

  function reopenChart(target: 'track' | 'commentary') {
    const { currentTrack, currentCountryCode, currentChartRef, currentMode } =
      audioStore.getState();
    if (!currentTrack || !currentCountryCode || !currentChartRef) return;
    const readCard = target === 'commentary';
    const targetMode =
      readCard && !isOnlyHere(currentTrack)
        ? DEFAULT_CHART_MODE
        : (currentMode ?? DEFAULT_CHART_MODE);
    if (currentCountryCode !== countryCode || currentChartRef !== chartRef) {
      window.history.pushState(
        null,
        '',
        chartPath(currentCountryCode, currentChartRef, targetMode),
      );
    } else if (readCard) {
      setMode(targetMode);
    }
    setSnap((s) => (s === 'hidden' || s === 'closed' ? 'peek' : s));
    if (readCard) {
      focusNonce.current += 1;
      setFocusIntent({ track: currentTrack, mode: targetMode, nonce: focusNonce.current });
    } else {
      setFocusIntent(null);
      setScrollSignal((n) => n + 1);
    }
  }

  // Roll out of a country into a fresh fairness-drawn one, the behaviour past
  // the last chart a country can offer.
  const rollOutOfCountry = useCallback(
    (fromCode: string, fromRef: ChartRef, fromTrack: ChartTrack): 'rolled' | null => {
      const { toggle, signalStep } = audioStore.getState();
      const { visited, drawableCodes, selectedCountry, setSelectedCountry } =
        globeChartStore.getState();
      const landing = planRoll(fromCode, seatIn(heardIn()), (exclude) =>
        pickShuffleCountry(visited, exclude, drawableCodes),
      );
      if (!landing) return null;
      // Playback first (same task as the triggering gesture or ended event),
      // then the record, then the landing side effects. The record must be
      // queued before setSelectedCountry so the selection subscription reads
      // the landing as the roll's own, not a manual pick to clear on. Arm the
      // resurface guard before the selection so the roll's settle continues
      // playback without reopening a dismissed sheet, but only when the code
      // actually changes: a no-op selection produces no settle, so an armed
      // flag would linger and swallow a later unrelated resurface. A draw lands
      // on the country's songs chart, the one every country has and the one a
      // fresh country opens on.
      toggle(landing.track, {
        countryCode: landing.code,
        chartRef: SONGS_CHART,
        mode: heardIn(),
      });
      setRollRecord({
        originCountryCode: fromCode,
        originChartRef: fromRef,
        originTrack: fromTrack,
        rolledToCode: landing.code,
      });
      if (landing.code !== selectedCountry) suppressResurfaceRef.current = true;
      setSelectedCountry(landing.code);
      // Spelled here rather than left to the sync effect: this screen's country
      // comes from the URL, which the store selection alone does not touch, so
      // a landing would otherwise go unrecorded there. Routed through the
      // shared path so the chart is dropped rather than silently left behind,
      // while the mode carries, so a roll in only here lands in only here.
      window.history.replaceState(null, '', chartPath(landing.code, SONGS_CHART, heardIn()));
      signalStep(1);
      flashSkip(1);
      trackEvent('next_executed', {
        country: fromCode,
        direction: 'next',
        outcome: 'rolled',
        from_rank: fromTrack.rank,
      });
      return 'rolled';
    },
    [audioStore, flashSkip, heardIn, seatIn],
  );

  // Continue into the next chart of the same country, reading candidates in
  // published order until one can play. The read is why this is the one step
  // outcome that settles asynchronously; a country whose charts are all spent
  // falls through to the cross-country roll, so listening still never
  // dead-ends (ADR-0017).
  const continueWithinCountry = useCallback(
    async (fromCode: string, fromRef: ChartRef, fromTrack: ChartTrack) => {
      const refs = playlistsAfter(charts.countries[fromCode], fromRef);
      const landing = await planChartContinuation(refs, (ref) => readChart(fromCode, ref));
      const { currentTrack, currentCountryCode, currentChartRef, toggle } = audioStore.getState();
      // The listener may have chosen something else while the read was in
      // flight; committing then would pull them out of it.
      if (
        !sameTrack(currentTrack, fromTrack) ||
        currentCountryCode !== fromCode ||
        currentChartRef !== fromRef
      ) {
        return;
      }
      if (!landing) {
        rollOutOfCountry(fromCode, fromRef, fromTrack);
        return;
      }
      toggle(landing.track, {
        countryCode: fromCode,
        chartRef: landing.ref,
        mode: heardIn(),
      });
      audioStore.getState().signalStep(1);
      flashSkip(1);
      trackEvent('next_executed', {
        country: fromCode,
        direction: 'next',
        outcome: 'continued',
        from_rank: fromTrack.rank,
      });

      // Bring the chart that took over on screen, but only for a listener who
      // was reading the one it continues from: anyone browsing elsewhere chose
      // that, and playback is theirs to hear, not to be moved by.
      const displayed = onScreenRef.current;
      if (displayed.countryCode === fromCode && displayed.chartRef === fromRef) {
        openChartRef.current(landing.ref);
      }
    },
    [audioStore, heardIn, charts.countries, readChart, flashSkip, rollOutOfCountry],
  );

  const playAdjacent = useCallback(
    (adj: ChartTrack, code: string, ref: ChartRef, fromTrack: ChartTrack, dir: 1 | -1) => {
      const { toggle, signalStep } = audioStore.getState();
      toggle(adj, { countryCode: code, chartRef: ref, mode: heardIn() });
      signalStep(dir);
      trackEvent('next_executed', {
        country: code,
        direction: dir === 1 ? 'next' : 'prev',
        outcome: 'adjacent',
        from_rank: fromTrack.rank,
      });
    },
    [audioStore, heardIn],
  );

  // A step off the end of the eager rows, or from a track past them, waits for
  // the rows past them, so a quick tap reaches the same track a slow one would.
  const stepThroughTail = useCallback(
    async (fromCode: string, fromTrack: ChartTrack, dir: 1 | -1) => {
      const wasPlaying = audioStore.getState().isPlaying;
      const deeper = await awaitTail(fromCode);
      const { currentTrack, currentCountryCode, currentChartRef, isPlaying } =
        audioStore.getState();
      // A pause during the read cancels the step, while a next pressed when
      // already paused still plays, and a track ending takes its own step.
      if (
        !sameTrack(currentTrack, fromTrack) ||
        currentCountryCode !== fromCode ||
        currentChartRef !== SONGS_CHART ||
        (wasPlaying && !isPlaying)
      ) {
        return;
      }
      // With the tail unreadable, the row before a track past the eager rows is
      // unknown, so prev stays put, as its disabled button already says.
      if (deeper === null && dir === -1) return;
      const rows = withPlaying(
        songsChartRows(heardIn(), charts.countries[fromCode].tracks, deeper),
        fromTrack,
      );
      const adj = findAdjacentPlayable(rows, fromTrack, dir);
      if (adj) {
        playAdjacent(adj, fromCode, SONGS_CHART, fromTrack, dir);
        flashSkip(dir);
      } else if (dir === 1) {
        rollOutOfCountry(fromCode, SONGS_CHART, fromTrack);
      }
    },
    [audioStore, awaitTail, charts.countries, flashSkip, heardIn, playAdjacent, rollOutOfCountry],
  );

  // Step within the chart being played, not the one on screen. Reads live audio
  // state so the callback survives track changes; it re-forms only when the
  // roll record turns over. Past the last playable, next continues into the
  // country's next chart and then into a fresh fairness-drawn country instead
  // of clamping; prev at a rolled-in chart's first playable rolls back to the
  // origin. Every next/prev surface routes through here, so all of them inherit
  // the roll.
  const step = useCallback(
    (dir: 1 | -1): 'adjacent' | 'rolled' | 'backRolled' | 'continued' | null => {
      const { currentTrack, currentCountryCode, currentChartRef, toggle, signalStep } =
        audioStore.getState();
      if (currentTrack === null || currentCountryCode === null || currentChartRef === null) {
        return null;
      }
      if (
        currentChartRef === SONGS_CHART &&
        pastEagerRows(charts.countries[currentCountryCode], currentTrack.rank) &&
        peekTail(currentCountryCode) === null
      ) {
        void stepThroughTail(currentCountryCode, currentTrack, dir);
        return 'continued';
      }
      const playing = tracksOf(currentCountryCode, currentChartRef, currentTrack);
      if (!playing) return null;
      const adj = findAdjacentPlayable(playing, currentTrack, dir);
      // Publish the direction after each real change, so every surface that
      // steps (buttons, swipe, media keys, auto-advance, and a roll)
      // feeds the one directional mini-player cue with no per-surface wiring.
      if (adj) {
        playAdjacent(adj, currentCountryCode, currentChartRef, currentTrack, dir);
        return 'adjacent';
      }
      if (dir === 1) {
        if (currentChartRef === SONGS_CHART && peekTail(currentCountryCode) === null) {
          void stepThroughTail(currentCountryCode, currentTrack, 1);
          return 'continued';
        }
        if (playlistsAfter(charts.countries[currentCountryCode], currentChartRef).length > 0) {
          void continueWithinCountry(currentCountryCode, currentChartRef, currentTrack);
          return 'continued';
        }
        return rollOutOfCountry(currentCountryCode, currentChartRef, currentTrack);
      }
      const playbackMode = heardIn();
      const back = backRollTarget(
        rollRecord,
        currentTrack,
        currentCountryCode,
        currentChartRef,
        seatIn(playbackMode),
      );
      if (!back) return null;
      toggle(back.track, {
        countryCode: back.countryCode,
        chartRef: back.chartRef,
        mode: playbackMode,
      });
      setRollRecord(null);
      const store = globeChartStore.getState();
      if (back.countryCode !== store.selectedCountry) suppressResurfaceRef.current = true;
      store.setSelectedCountry(back.countryCode);
      window.history.replaceState(
        null,
        '',
        chartPath(back.countryCode, back.chartRef, playbackMode),
      );
      signalStep(dir);
      flashSkip(-1);
      trackEvent('next_executed', {
        country: currentCountryCode,
        direction: 'prev',
        outcome: 'back_rolled',
        from_rank: currentTrack.rank,
      });
      return 'backRolled';
    },
    [
      audioStore,
      heardIn,
      charts.countries,
      rollRecord,
      flashSkip,
      tracksOf,
      seatIn,
      peekTail,
      playAdjacent,
      stepThroughTail,
      continueWithinCountry,
      rollOutOfCountry,
    ],
  );
  const goPrev = useCallback(() => step(-1), [step]);
  const goNext = useCallback(() => step(1), [step]);

  // A track ending advances through the same step as the buttons, swipe, and
  // media keys, so every "next track" shares one adjacency rule and,
  // past the last playable, the same roll into a fresh country. A direct store
  // subscription (not a selector + effect) because the ended signal is an
  // external event to react to, not state this screen renders; the signal diff
  // means only an actual ended event advances, never a resubscribe. step is an
  // Effect Event so its dep churn (it re-forms on every rollRecord change) never
  // tears down and re-subscribes the store listener.
  const advanceOnEnded = useEffectEvent(() => step(1));
  useEffect(() => {
    return audioStore.subscribe((state, prev) => {
      if (state.endedSignal !== prev.endedSignal) advanceOnEnded();
    });
  }, [audioStore]);

  const canPrev = useMemo(() => {
    if (currentTrack === null || currentCountryCode === null || currentChartRef === null) {
      return false;
    }
    const playing = tracksOf(currentCountryCode, currentChartRef, currentTrack);
    if (playing && findAdjacentPlayable(playing, currentTrack, -1) !== null) {
      return true;
    }
    return (
      backRollTarget(
        rollRecord,
        currentTrack,
        currentCountryCode,
        currentChartRef,
        seatIn(currentMode ?? mode),
      ) !== null
    );
  }, [
    currentTrack,
    currentCountryCode,
    currentChartRef,
    rollRecord,
    tracksOf,
    seatIn,
    currentMode,
    mode,
  ]);
  // Next never dead-ends while listening: past the last playable the step
  // continues into the country's next chart and then into a fresh country, and
  // if even the bounded redraws fail it no-ops, so the button need not predict
  // the draw.
  const canNext = hasCurrentTrack && currentCountryCode !== null;

  // The plain adjacent tracks, for the mini-player's swipe rail preview. Null at
  // a chart end, where the step moves to another chart rather than a neighbour
  // (that target isn't previewed: it's a bigger context change on commit).
  const [prevTrack, nextTrack] = useMemo(() => {
    if (currentTrack === null || currentCountryCode === null || currentChartRef === null) {
      return [null, null] as const;
    }
    const playing = tracksOf(currentCountryCode, currentChartRef, currentTrack);
    if (!playing) return [null, null] as const;
    return [
      findAdjacentPlayable(playing, currentTrack, -1),
      findAdjacentPlayable(playing, currentTrack, 1),
    ] as const;
  }, [currentTrack, currentCountryCode, currentChartRef, tracksOf]);

  // Skip lives here, not in the audio store: routing prev/next needs the chart
  // data to find the adjacent playable track, which the store doesn't hold.
  useEffect(() => {
    setSkipHandlers({ previoustrack: goPrev, nexttrack: goNext });
  }, [goPrev, goNext]);

  // Mirror the mode to the globe, which sits outside this tree: it writes the
  // country URL on every settle and can't read the query back, so without this
  // a fling landing would relabel to the default mode and drop the one the
  // listener is reading in.
  useEffect(() => {
    globeChartStore.getState().setChartMode(mode);
  }, [mode]);

  // Play what a shuffle draws, on the draw rather than on the settle a second
  // later, so playback stays as close to the press as this seam allows (#148).
  // Every other landing selects and waits to be asked. shuffleSeat holds the
  // choice of what plays, so a later lens is a change there alone.
  //
  // A draw asks for music, never for silence. The draw excludes only the
  // country on screen, so it can land on the one already sounding, and toggle
  // would read that as a second press and stop it.
  const playShuffleLanding = (code: string) => {
    const seat = shuffleSeat(charts.countries[code]);
    if (seat === null) return;
    const state = audioStore.getState();
    const alreadySounding =
      state.isPlaying &&
      sameTrack(state.currentTrack, seat) &&
      state.currentCountryCode === code &&
      state.currentChartRef === SONGS_CHART;
    if (alreadySounding) return;
    // The screen follows too: while the listener looks at the playing chart,
    // playback takes the mode on screen, which would undo a stamp left alone.
    const seatMode = shuffleSeatMode(seat, modeRef.current);
    if (seatMode !== modeRef.current) setMode(seatMode);
    audioStore
      .getState()
      .toggle(seat, { countryCode: code, chartRef: SONGS_CHART, mode: seatMode }, 'shuffle');
  };

  // Globe signals, handled inside the store's change callback (the pattern for
  // an external system) so none costs the screen a re-render. A shuffle landing
  // plays. A tap step latches the chevrons' record, so they retire even when the
  // step landed while they were hidden, and a drag landing records the drag
  // lesson even after the tour is gone, which is what the chevrons wait on. Any selection that isn't the roll's own
  // landing discards the back-roll record, which is how a manual country pick
  // clears it. An Effect Event captures the latest callbacks so the store
  // listener subscribes once for the screen's life, never re-subscribing on
  // their churn.
  const onGlobeSignal = useEffectEvent((state: GlobeChartState, prev: GlobeChartState) => {
    if (state.shuffleLanded !== prev.shuffleLanded && state.shuffleLanded !== null) {
      playShuffleLanding(state.shuffleLanded.code);
    }
    if (state.settleSignal !== prev.settleSignal) {
      const { via, changed } = state.lastSettle;
      if (via === 'step') markUsed();
      if (via === 'drag' && changed) markLearned('drag');
    }
    if (state.selectedCountry !== prev.selectedCountry) {
      setRollRecord((record) => recordAfterSelection(record, state.selectedCountry));
    }
  });
  useEffect(() => globeChartStore.subscribe(onGlobeSignal), []);

  if (preview && !currentTrack) {
    return (
      <MotionPreview
        onDismiss={() => window.history.replaceState(null, '', countryPath(countryCode))}
      />
    );
  }

  return (
    <>
      {waiting ? (
        <p
          role="status"
          className="fixed inset-x-4 bottom-32 mx-auto w-fit rounded-lg bg-night px-4 py-3 text-small text-fg-1"
        >
          The chart for {country.name} isn’t available yet. Choose another country.
        </p>
      ) : (
        <ChartSheet
          country={country}
          chart={chart}
          countryCode={countryCode}
          mode={mode}
          onModeChange={(nextMode) => {
            setFocusIntent(null);
            setMode(nextMode);
          }}
          snap={snap}
          onSnapChange={setSnap}
          currentTrackRank={currentTrackRank}
          currentCountryCode={currentCountryCode}
          currentChartRef={currentChartRef}
          hasMiniPlayer={hasCurrentTrack}
          scrollSignal={scrollSignal}
          stepSignal={lastStep?.nonce ?? 0}
          focusIntent={focusIntent?.mode === mode ? focusIntent : null}
        />
      )}
      <MiniPlayer
        onTap={() => reopenChart('track')}
        onCommentary={() => reopenChart('commentary')}
        onPrev={goPrev}
        onNext={goNext}
        canPrev={canPrev}
        canNext={canNext}
        prevTrack={prevTrack}
        nextTrack={nextTrack}
      />
      <EdgeChevrons sheetSnap={snap} />
      <SkipFlash skip={skipFlash} sheetSnap={snap} />
      <TourHost snap={snap} currentTrackKey={currentTrack?.previewUrl ?? null} />
    </>
  );
}
