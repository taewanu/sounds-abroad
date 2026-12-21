'use client';

import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { PillButton } from '@/components/ui/pill-button';
import { ESCAPE_LAYER, useEscapeLayer } from '@/components/use-escape-layer';
import {
  preferredScrollBehavior,
  prefersReducedMotion,
  usePrefersReducedMotion,
} from '@/components/use-prefers-reduced-motion';
import { track as trackEvent } from '@/lib/analytics';
import { songsChartRows, type ChartMode } from '@/lib/chart-mode';
import { SONGS_CHART, type ChartRef } from '@/lib/chart-ref';
import type { ChartTrack, Country } from '@/lib/chart-schema';
import { countryGem } from '@/lib/select-gem';
import { sameTrack } from '@/lib/track-identity';

import { ChartRail } from './chart-rail';
import { CHART_PANEL_ID, chartTabId } from './chart-tabs';
import { firstCommentaryRank } from './first-commentary-rank';
import { GemCard } from './gem-card';
import { ModeEmpty } from './mode-empty';
import { ModeTabs } from './mode-tabs';
import { TailUnread } from './tail-unread';
import { TrackRow } from './track-row';
import type { ChartTracksState } from './use-chart-tracks';
import { ROW_COLLAPSE_MS, useRowTransitions } from './use-row-transitions';

export type SnapState = 'hidden' | 'closed' | 'peek' | 'full';

export interface ChartSheetProps {
  country: Country;
  // Which of the country's charts is on screen, its tracks, and how to move
  // between them. Held above the sheet because playback reads it too.
  chart: ChartTracksState;
  countryCode: string;
  // Held above the sheet for the same reason the chart selection is: playback
  // resolves against it.
  mode: ChartMode;
  onModeChange: (mode: ChartMode) => void;
  snap: SnapState;
  onSnapChange: (snap: SnapState) => void;
  currentTrackRank?: number | null;
  // Where playback sits. Ranks repeat across a country's charts as well as
  // across countries, so a rank alone cannot say whether the playing row is one
  // of the rows on screen.
  currentCountryCode?: string | null;
  currentChartRef?: ChartRef | null;
  hasMiniPlayer?: boolean;
  scrollSignal?: number;
  // Bumped on a skip / auto-advance (the step nonce). The auto-scroll follows an
  // indirect track change (a skip reveals the new row) but not a direct tap (the
  // tapped item is already under the finger), so it gates on this, not the raw
  // rank change, which can't tell the two apart.
  stepSignal?: number;
  // An outside ask (the mini-player's commentary badge) to open a row's focused
  // reader card; the nonce marks each ask so dep-only re-runs never re-focus.
  focusIntent?: { track: ChartTrack; nonce: number } | null;
}

// translateY as a fraction of the sheet's own height at each snap: full shows
// all of it, hidden pushes it fully below the viewport, peek leaves ~35% (the
// height the <ol> max-height clamp is tuned to).
export const SNAP_Y_PCT: Record<SnapState, number> = {
  full: 0,
  peek: 65,
  closed: 90,
  hidden: 100,
};

const SNAP_Y: Record<SnapState, string> = {
  full: `${SNAP_Y_PCT.full}%`,
  peek: `${SNAP_Y_PCT.peek}%`,
  closed: `${SNAP_Y_PCT.closed}%`,
  hidden: `${SNAP_Y_PCT.hidden}%`,
};

// True when the whole row sits inside the list's scroll viewport. Reveal-only
// auto-scroll uses this to leave an already-visible now-playing row untouched;
// only a partially- or fully-clipped row is scrolled into view. The 1px
// tolerance absorbs sub-pixel layout rounding so a hair's clip doesn't read as
// hidden and trigger a needless scroll.
function isRowFullyVisible(row: HTMLElement, viewport: HTMLElement): boolean {
  const r = row.getBoundingClientRect();
  const v = viewport.getBoundingClientRect();
  return r.top >= v.top - 1 && r.bottom <= v.bottom + 1;
}

// How long the row arrival runs in total: its own length plus the stagger across
// the rows that carry one. Mirrors chart-rows-in and ENTER_STAGGER_ROWS.
export const ROWS_ENTER_TOTAL_MS = 320 + 7 * 20;

const SNAP_ORDER: SnapState[] = ['full', 'peek', 'closed', 'hidden'];

// Pointer travel (px) before a press becomes a drag, so a tap on the handle
// toggles cleanly instead of flickering the list clamp.
const DRAG_THRESHOLD_PX = 4;
// Release velocity (px/ms) projected this many ms ahead to pick the settle
// target, so a fast flick carries past the nearest stop.
const VELOCITY_PROJECTION_MS = 120;
const SETTLE_EASING = '0.34s cubic-bezier(0.22, 1, 0.36, 1)';
const SETTLE_TRANSITION = `transform ${SETTLE_EASING}`;
// The sheet is bottom-anchored at full height, so its top edge sits at its
// translateY in px (0 at full). The badge is fixed near the screen top (see
// country-selector.tsx: ~16px inset, ~48px tall), so the recede is keyed to that
// edge in absolute px, not a fraction of sheet height. As the edge rises into the
// badge the cover ramps 0→1: it starts a lead ahead of contact and finishes just
// above the badge's bottom, so the badge is gone before the grip reaches it. Tune
// with the LEAD/DONE offsets; mirror BADGE_BOTTOM_PX if the badge is restyled.
const BADGE_BOTTOM_PX = 64; // 16px top inset + ~48px tall
const RECEDE_LEAD_PX = 76; // begin fading this far before the edge meets the badge
const RECEDE_DONE_PX = 16; // finish fading this far above the badge's bottom
const COVER_START_PX = BADGE_BOTTOM_PX + RECEDE_LEAD_PX; // edge here → fade starts
const COVER_END_PX = BADGE_BOTTOM_PX - RECEDE_DONE_PX; // edge here → badge gone
const ROOT_SETTLE_TRANSITION = `--sheet-cover ${SETTLE_EASING}, --globe-lift ${SETTLE_EASING}`;

// Mirror MiniPlayer's rendered height: pt-3 (12px) + h-12 artwork (48px)
// + pb-[max(env(safe-area-inset-bottom), 12px)]. Tracks the iOS safe-area
// inset so the sheet doesn't sit under the mini on notched devices.
const MINI_PLAYER_GAP = 'calc(60px + max(env(safe-area-inset-bottom), 12px))';

const SHEET_STYLE_WITH_MINI = {
  bottom: MINI_PLAYER_GAP,
  height: `calc(100dvh - ${MINI_PLAYER_GAP})`,
} as const;
const SHEET_STYLE_NO_MINI = { bottom: 0, height: '100dvh' } as const;

// Nearest snap to a projected position, restricted to one step from the current
// snap so every stop is a required waypoint (a drag can't skip peek).
function nextSnap(current: SnapState, projectedPx: number, height: number): SnapState {
  const projectedPct = (projectedPx / height) * 100;
  const idx = SNAP_ORDER.indexOf(current);
  const candidates: SnapState[] = [current];
  if (idx > 0) candidates.push(SNAP_ORDER[idx - 1]);
  if (idx < SNAP_ORDER.length - 1) candidates.push(SNAP_ORDER[idx + 1]);

  let nearest: SnapState = current;
  let minDist = Infinity;
  for (const s of candidates) {
    const dist = Math.abs(SNAP_Y_PCT[s] - projectedPct);
    if (dist < minDist) {
      minDist = dist;
      nearest = s;
    }
  }
  return nearest;
}

export function ChartSheet({
  country,
  chart,
  countryCode,
  mode,
  onModeChange,
  snap,
  onSnapChange,
  currentTrackRank = null,
  currentCountryCode = null,
  currentChartRef = null,
  hasMiniPlayer = false,
  scrollSignal = 0,
  stepSignal = 0,
  focusIntent = null,
}: ChartSheetProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const olRef = useRef<HTMLOListElement | null>(null);
  const gripRef = useRef<HTMLButtonElement | null>(null);
  const dragJustEndedRef = useRef(false);
  const reducedMotion = usePrefersReducedMotion();
  // Collapsed to its strip or gone below the screen, so Escape has nothing to close.
  const minimized = snap === 'closed' || snap === 'hidden';

  // Both derive from the songs chart rather than the open one. Commentary and
  // spread are carried by the songs axis alone, so a playlist chart has neither
  // a hinted row nor a gem to open with (ADR-0017).
  const onSongsChart = chart.ref === SONGS_CHART;
  const hasRail = (country.playlists?.length ?? 0) > 0;

  // Whether what is playing sits outside the list on screen. Only while it is
  // inside does the playing rank name a row here; from any other chart, that
  // rank belongs to an unrelated row of the one being browsed.
  const otherChartPlaying =
    currentCountryCode !== null &&
    (currentCountryCode !== countryCode || currentChartRef !== chart.ref);

  // A playlist chart travels whole and carries no spread, so it is shown as it
  // arrived; the songs chart is assembled to the mode.
  const onlyHereMode = onSongsChart && mode === 'only_here';
  const rows = useMemo(
    () => (onSongsChart ? songsChartRows(mode, chart.tracks, chart.tail) : chart.tracks),
    [onSongsChart, mode, chart.tracks, chart.tail],
  );

  // Only the songs chart has more to fetch, and only until it has been fetched
  // or has failed. The sentinel sits under the last row, so reading that far is
  // the ask: no button, and nothing fetched for a listener who never gets there.
  const tailReachable = onSongsChart && chart.tail === null && !chart.tailFailed;
  const tailSentinelRef = useRef<HTMLLIElement | null>(null);
  const { readTail } = chart;
  useEffect(() => {
    const el = tailSentinelRef.current;
    if (!tailReachable || !el) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) readTail();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [tailReachable, readTail, chart.ref]);

  // Being in Only here is the ask for the rest of the chart. An effect, not the
  // switch handler: the mode outlives a country change, so arriving already in
  // it is the other way in. Idempotent per country.
  useEffect(() => {
    if (onlyHereMode && tailReachable) readTail();
  }, [onlyHereMode, tailReachable, readTail]);

  // Recorded on the ask, so a mode whose rows never landed still counts. Landing
  // on a country is already chart_opened, so only a switch is a mode opening.
  const openMode = useCallback(
    (next: ChartMode) => {
      if (next === mode) return;
      onModeChange(next);
      trackEvent('chart_mode_opened', { country: countryCode, mode: next });
    },
    [mode, onModeChange, countryCode],
  );

  // The chart stops short of what it names, the rest having failed to load.
  const tailUnread = onSongsChart && chart.tailFailed;

  const modeSettled = onlyHereMode && chart.tail !== null && !chart.tailPending && !tailUnread;
  const countsMissing =
    modeSettled &&
    (chart.tracks.some((track) => track.spread === undefined) ||
      chart.tail?.some((track) => track.spread === undefined));
  const modeIsEmpty = modeSettled && !countsMissing && rows.length === 0;

  // Until the rest lands, Only here is filtering a quarter of the chart, which
  // would otherwise read as a short answer rather than an unfinished one.
  const waitingMode: ChartMode | null = onlyHereMode && chart.tailPending ? 'only_here' : null;

  // Only a whole list that arrived at once moves: one the listener waited for
  // has already been announced by the wait, and a fresh country by the globe. A
  // mode switch is not a new list, so it is left out here and moved as a diff
  // below (its rows collapse and open rather than re-entering as one).
  const [shownList, setShownList] = useState({
    countryCode,
    chartRef: chart.ref,
  });
  const [rowsEntering, setRowsEntering] = useState(false);
  // Remembered rather than read off `pending`, which is null again by the time
  // the chart it was waiting for is the one on screen.
  const [waitedForList, setWaitedForList] = useState(false);
  if (chart.pending !== null && !waitedForList) setWaitedForList(true);
  if (shownList.countryCode !== countryCode || shownList.chartRef !== chart.ref) {
    setRowsEntering(shownList.countryCode === countryCode && !waitedForList);
    setWaitedForList(false);
    setShownList({ countryCode, chartRef: chart.ref });
  }

  // Cleared once the rows have landed: left on, it would animate the deeper rows
  // appended to this same list later, which arrive rather than replace.
  useEffect(() => {
    if (!rowsEntering) return;
    const id = setTimeout(() => setRowsEntering(false), ROWS_ENTER_TOTAL_MS);
    return () => clearTimeout(id);
  }, [rowsEntering]);

  // The list remounts on a country or chart change, so two unrelated rankings
  // never reuse rows; a mode switch keeps the mount and moves its diff, so it is
  // left out of the mount key. The reveal still watches a mode change through
  // listKey below, which does carry it.
  const listMountKey = `${countryCode}:${chart.ref}`;
  const listKey = `${listMountKey}:${mode}`;

  // The closed strip's height follows the viewport's, so whether the rail and
  // tabs show in it is measured; unmeasured, they count as on screen.
  const railRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [offscreen, setOffscreen] = useState({ rail: false, tabs: false });
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const parts = new Map<Element, keyof typeof offscreen>();
    if (railRef.current) parts.set(railRef.current, 'rail');
    if (tabsRef.current) parts.set(tabsRef.current, 'tabs');
    const observer = new IntersectionObserver((entries) =>
      setOffscreen((prev) => {
        const next = { ...prev };
        for (const entry of entries) {
          const part = parts.get(entry.target);
          if (part) next[part] = !entry.isIntersecting;
        }
        return next.rail === prev.rail && next.tabs === prev.tabs ? prev : next;
      }),
    );
    for (const el of parts.keys()) observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const closed = snap === 'closed';

  // The rows to render, each tagged for the collapse/expand a mode switch plays.
  const displayRows = useRowTransitions(rows, listMountKey, mode);

  // The one row eligible for the commentary discovery pulse, recomputed per
  // country (the <ol> remounts on country change, resetting the hint).
  const hintRank = useMemo(
    () => (onSongsChart ? firstCommentaryRank(country.tracks) : null),
    [onSongsChart, country.tracks],
  );

  // countryGem returns null for an empty track list (a failed crawl with no
  // carried-forward snapshot can leave a country with none, and that country
  // is reachable via both a random landing and a direct country link); otherwise it
  // always returns a gem, so the card renders on every landing with real
  // tracks, regardless of how it was reached.
  //
  // Kept out of Only here, whose claim its weakest tier would contradict: that
  // tier stands in when nothing on the chart is exclusive, the very thing that
  // mode says. Computed all the same and hidden by collapse rather than nulled,
  // so it folds away with the rows on a switch instead of vanishing.
  const gemSelection = useMemo(
    () => (onSongsChart ? countryGem(country) : null),
    [onSongsChart, country],
  );

  // Lifts the peek max-height clamp so the list fills the sheet while it's
  // dragged; only toggled at gesture start/end, never per frame.
  const [isDragging, setIsDragging] = useState(false);

  // A commentary track opened into its focused reader card, by rank; one at a
  // time. A focus is scoped to the country it opened in: reset it when the
  // country changes by adjusting state during render, not in an effect (which
  // would flag a cascading setState, and would leave the focus latent to re-open
  // on return to that country).
  const [focusedRank, setFocusedRank] = useState<number | null>(null);
  const [focusCountry, setFocusCountry] = useState(countryCode);
  // A mode switch closes an open card too: the row it sits in may be one the
  // switch drops, and a focused card is taller than a row's collapse can hold,
  // so it would clip on the way out.
  const [focusMode, setFocusMode] = useState(mode);
  // The rank find-in-page revealed, while its card is the one open. Nobody chose
  // to read that card, so it neither counts as a read nor recedes the other rows:
  // inert rows would hide their text from the next search.
  const [foundRank, setFoundRank] = useState<number | null>(null);
  const reading = focusedRank !== null && focusedRank !== foundRank;
  // Fire commentary_opened when a card opens or switches, never on close.
  const prevFocusedRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevFocusedRef.current;
    prevFocusedRef.current = focusedRank;
    if (focusedRank !== null && focusedRank !== prev && focusedRank !== foundRank) {
      trackEvent('commentary_opened', {
        country: countryCode,
        rank: focusedRank,
      });
    }
  }, [focusedRank, foundRank, countryCode]);
  if (focusedRank === null && foundRank !== null) setFoundRank(null);
  if (focusCountry !== countryCode || focusMode !== mode) {
    setFocusCountry(countryCode);
    setFocusMode(mode);
    setFocusedRank(null);
  }

  // Apply an outside focus ask during render (the same idiom as the reset
  // above, placed after it so it wins on the same pass). Ranks repeat across
  // charts, so the intent targets its row only once the chart on screen is the
  // playing one; until then the nonce stays unconsumed, so the focus lands
  // after the change instead of being clobbered by its reset. The badge
  // toggles: a fresh ask for the row already focused closes it, so the
  // mini-player button both opens and dismisses its own card.
  const [consumedFocusNonce, setConsumedFocusNonce] = useState(0);
  if (
    focusIntent !== null &&
    focusIntent.nonce !== consumedFocusNonce &&
    !otherChartPlaying &&
    displayRows.some(
      ({ track, transition }) =>
        transition === 'stable' &&
        track.rank === focusIntent.track.rank &&
        track.commentary &&
        rows.includes(track) &&
        sameTrack(track, focusIntent.track),
    )
  ) {
    const { rank } = focusIntent.track;
    setConsumedFocusNonce(focusIntent.nonce);
    setFocusedRank((cur) => (cur === rank ? null : rank));
  }

  useEscapeLayer(focusedRank !== null, ESCAPE_LAYER.card, () => setFocusedRank(null));

  // While a card is focused, dismiss on a click outside it (a dimmed sibling,
  // the sheet chrome). Dismiss on click, not pointerdown: closing un-dims the
  // siblings, so a pointerdown-close would restore a sibling's pointer-events
  // before its click landed and play that track. A dimmed sibling stays
  // pointer-events-none through the whole click, so the click targets the list
  // behind it (never the row's play button) and only closes.
  useEffect(() => {
    if (focusedRank === null) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      // Keep the card open for clicks on the card itself, and for anything
      // outside the sheet (the mini-player and other persistent chrome): only a
      // click on the sheet's own dimmed area collapses it.
      if (target?.closest('[data-commentary-card]')) return;
      if (!sheetRef.current?.contains(target)) return;
      setFocusedRank(null);
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, [focusedRank]);

  // Mount-time snap, captured once. React writes this transform for SSR/first
  // paint and never reconciles it (it never changes across renders), so the
  // gesture and settle code own the transform imperatively from then on. Do not
  // change this to SNAP_Y[snap]: a per-render value would make React rewrite the
  // transform every render and fight the imperative writes.
  const [initialSnap] = useState(snap);

  // Transient gesture state, held in refs so per-frame updates never re-render.
  const curYRef = useRef(0); // current translateY (px)
  const heightRef = useRef(0); // sheet height (px), cached at drag start
  const pressedRef = useRef(false); // pointer down, drag not yet committed
  const draggingRef = useRef(false); // committed to driving the sheet
  const canHandoffRef = useRef(false); // gesture began in the scrolled list at full
  const startYRef = useRef(0); // pointer Y at press (threshold reference)
  const baseYRef = useRef(0); // pointer Y at the drag baseline
  const baseTransRef = useRef(0); // translateY at the drag baseline
  const lastYRef = useRef(0);
  const lastTRef = useRef(0);
  const velRef = useRef(0);

  // Kept in refs so the long-lived touch listeners read the latest value
  // without re-attaching when the prop or snap changes.
  const snapRef = useRef(snap);
  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);
  const onSnapChangeRef = useRef(onSnapChange);
  useEffect(() => {
    onSnapChangeRef.current = onSnapChange;
  }, [onSnapChange]);

  const sheetHeight = useCallback(() => sheetRef.current?.offsetHeight || window.innerHeight, []);

  const snapPx = useCallback(
    (s: SnapState) => (SNAP_Y_PCT[s] / 100) * sheetHeight(),
    [sheetHeight],
  );

  // Drive the transform directly on the node. A MotionValue binding did not
  // apply reliably mid-gesture on iOS; direct writes also keep per-frame
  // updates off the React render path.
  const setY = useCallback((px: number) => {
    curYRef.current = px;
    const el = sheetRef.current;
    if (el) el.style.transform = `translateY(${px}px)`;
    const cover = Math.min(1, Math.max(0, (COVER_START_PX - px) / (COVER_START_PX - COVER_END_PX)));
    const root = document.documentElement.style;
    root.setProperty('--sheet-cover', String(cover));
    // The sheet's top edge sits at `px`, so lifting the globe by half the covered
    // height centres it in the area the sheet leaves uncovered.
    const covered = Math.min(window.innerHeight, Math.max(0, window.innerHeight - px));
    root.setProperty('--globe-lift', `${covered / 2}px`);
  }, []);

  const applySnap = useCallback(
    (s: SnapState, settle: boolean) => {
      const animate = settle && !prefersReducedMotion();
      const el = sheetRef.current;
      if (el) el.style.transition = animate ? SETTLE_TRANSITION : 'none';
      // Ease the badge's recede and the globe's lift the same way, so they settle in step.
      document.documentElement.style.transition = animate ? ROOT_SETTLE_TRANSITION : 'none';
      setY(snapPx(s));
    },
    [setY, snapPx],
  );

  // Rubber-band past the top (full) and bottom (hidden) edges.
  const withResistance = useCallback((px: number) => {
    const max = heightRef.current;
    if (px < 0) return px * 0.25;
    if (px > max) return max + (px - max) * 0.25;
    return px;
  }, []);

  const trackVelocity = useCallback((y: number, t: number) => {
    const dt = t - lastTRef.current;
    if (dt > 0) velRef.current = (y - lastYRef.current) / dt;
    lastYRef.current = y;
    lastTRef.current = t;
  }, []);

  // Live translateY in px, read from the rendered matrix so grabbing the sheet
  // mid-settle picks up its actual position instead of the snap target.
  const readCurrentY = useCallback((): number => {
    const el = sheetRef.current;
    if (!el || typeof DOMMatrixReadOnly === 'undefined') return curYRef.current;
    const transform = getComputedStyle(el).transform;
    if (!transform || transform === 'none') return curYRef.current;
    try {
      return new DOMMatrixReadOnly(transform).m42;
    } catch {
      return curYRef.current;
    }
  }, []);

  const moveDrag = useCallback(
    (pointerY: number) => {
      setY(withResistance(baseTransRef.current + (pointerY - baseYRef.current)));
    },
    [setY, withResistance],
  );

  // Commit a press to a drag: freeze the sheet at its current position and
  // baseline the gesture there so it tracks the finger without jumping.
  const commitDrag = useCallback(
    (pointerY: number) => {
      const el = sheetRef.current;
      const currentY = readCurrentY();
      if (el) el.style.transition = 'none';
      // Drop the badge's and the globe's settle easing too, so they track the finger 1:1.
      document.documentElement.style.transition = 'none';
      heightRef.current = el?.offsetHeight || window.innerHeight;
      baseYRef.current = pointerY;
      baseTransRef.current = currentY;
      setY(currentY);
      pressedRef.current = false;
      draggingRef.current = true;
      document.body.style.userSelect = 'none';
      setIsDragging(true);
    },
    [readCurrentY, setY],
  );

  const endDrag = useCallback(() => {
    const projected = curYRef.current + velRef.current * VELOCITY_PROJECTION_MS;
    const next = nextSnap(snapRef.current, projected, heightRef.current);
    draggingRef.current = false;
    canHandoffRef.current = false;
    setIsDragging(false);
    if (next === snapRef.current) {
      // Same snap: no prop change to drive the settle effect, so settle here.
      applySnap(next, true);
    } else {
      onSnapChangeRef.current(next);
    }
  }, [applySnap]);

  // Per-move handler shared by touch and pointer. Returns true once the gesture
  // owns the move so the caller can preventDefault.
  const dragMove = useCallback(
    (pointerY: number, t: number): boolean => {
      trackVelocity(pointerY, t);
      if (draggingRef.current) {
        moveDrag(pointerY);
        return true;
      }
      if (pressedRef.current && Math.abs(pointerY - startYRef.current) > DRAG_THRESHOLD_PX) {
        commitDrag(pointerY);
        moveDrag(pointerY);
        return true;
      }
      return false;
    },
    [trackVelocity, moveDrag, commitDrag],
  );

  // Arm a press as a drag candidate (threshold decides if it becomes a drag).
  const armPress = useCallback((pointerY: number, t: number) => {
    startYRef.current = pointerY;
    lastYRef.current = pointerY;
    lastTRef.current = t;
    velRef.current = 0;
    pressedRef.current = true;
    draggingRef.current = false;
  }, []);

  const endGesture = useCallback(() => {
    document.body.style.userSelect = '';
    pressedRef.current = false;
    if (draggingRef.current) {
      endDrag();
      // Lapses after the release's task, so a click that never comes cannot
      // eat a later one.
      dragJustEndedRef.current = true;
      setTimeout(() => {
        dragJustEndedRef.current = false;
      }, 0);
    } else canHandoffRef.current = false;
  }, [endDrag]);

  // A press that became a drag must not also click the control it started on,
  // which the drag carried along under the pointer.
  const swallowClickAfterDrag = useCallback((e: ReactMouseEvent) => {
    if (!dragJustEndedRef.current) return;
    dragJustEndedRef.current = false;
    e.stopPropagation();
    e.preventDefault();
  }, []);

  // Settle to the current snap on prop change, and re-place when the mini-player
  // toggles the sheet height. The first run jumps without a transition so the
  // server-rendered position isn't animated on mount.
  const didMountRef = useRef(false);
  useEffect(() => {
    applySnap(snap, didMountRef.current);
    didMountRef.current = true;
  }, [snap, hasMiniPlayer, applySnap]);

  // The badge and the globe read --sheet-cover and --globe-lift off :root and
  // outlive this sheet (they're layout backdrops). Clear both on unmount so a
  // route change at full doesn't strand them placed around a sheet that's gone.
  useEffect(() => {
    return () => {
      const root = document.documentElement;
      root.style.removeProperty('transition');
      root.style.setProperty('--sheet-cover', '0');
      root.style.setProperty('--globe-lift', '0px');
    };
  }, []);

  // The transform is in px, so it does not track height changes on its own.
  // Re-place the sheet at its current snap when the viewport resizes (rotation,
  // desktop resize) so the partial snaps do not drift; no animation, and never
  // while a drag owns the transform.
  useEffect(() => {
    const onResize = () => {
      if (!draggingRef.current) applySnap(snapRef.current, false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [applySnap]);

  // Touch controller. Attached imperatively so touchmove is non-passive and can
  // preventDefault to interrupt native scroll at the hand-off boundary.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;

    const onTouchStart = (e: TouchEvent) => {
      // Ignore secondary touches while a gesture is already active so a stray
      // second finger can't reset an in-progress drag.
      if (pressedRef.current || draggingRef.current || canHandoffRef.current) {
        return;
      }
      const t = e.touches[0];
      if (snapRef.current === 'full' && olRef.current?.contains(e.target as Node)) {
        // Full + list: let it scroll natively and watch for the hand-off, so a
        // downward pull past the top continues into a sheet collapse.
        lastYRef.current = t.clientY;
        lastTRef.current = e.timeStamp;
        velRef.current = 0;
        canHandoffRef.current = true;
        pressedRef.current = false;
        draggingRef.current = false;
      } else {
        armPress(t.clientY, e.timeStamp);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const cy = e.touches[0].clientY;
      // Native scroll phase: take the gesture over once the list is at the top
      // and the finger is still pulling down. The baseline reset in commitDrag
      // keeps the sheet from jumping.
      if (canHandoffRef.current && !draggingRef.current) {
        const pullingDown = cy - lastYRef.current > 0;
        trackVelocity(cy, e.timeStamp);
        const list = olRef.current;
        if ((!list || list.scrollTop <= 0) && pullingDown) {
          commitDrag(cy);
          e.preventDefault();
          moveDrag(cy);
        }
        return;
      }
      if (dragMove(cy, e.timeStamp)) e.preventDefault();
    };

    const onTouchEnd = () => endGesture();

    sheet.addEventListener('touchstart', onTouchStart, { passive: true });
    sheet.addEventListener('touchmove', onTouchMove, { passive: false });
    sheet.addEventListener('touchend', onTouchEnd, { passive: true });
    sheet.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      sheet.removeEventListener('touchstart', onTouchStart);
      sheet.removeEventListener('touchmove', onTouchMove);
      sheet.removeEventListener('touchend', onTouchEnd);
      sheet.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [armPress, commitDrag, dragMove, moveDrag, trackVelocity, endGesture]);

  // Pointer (mouse/pen) drag for desktop, where there's no native touch scroll
  // to hand off from. Touch goes through the listeners above. Window listeners
  // with no pointer capture so a tap still fires the handle button's click.
  const handlePointerDown = useCallback(
    (e: ReactPointerEvent) => {
      if (e.pointerType === 'touch') return;
      const list = olRef.current;
      if (list && list.contains(e.target as Node) && list.scrollTop > 0) return;
      armPress(e.clientY, e.timeStamp);
      const onMove = (ev: PointerEvent) => {
        dragMove(ev.clientY, ev.timeStamp);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        endGesture();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [armPress, dragMove, endGesture],
  );

  const handleToggle = useCallback(() => {
    onSnapChange(snap === 'peek' ? 'full' : 'peek');
  }, [snap, onSnapChange]);

  useEscapeLayer(!minimized, ESCAPE_LAYER.sheet, (e) => {
    // Leave Escape to the focused control when it owns a field-local cancel
    // (a range/text input, a select), matching the Space handler's guard.
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    // Collapsing can leave the focused control below the screen and inert, so
    // focus moves to the grip, which stays on screen as the way back up.
    if (sheetRef.current?.contains(document.activeElement)) {
      gripRef.current?.focus();
    }
    onSnapChange('closed');
  });

  // Bumped when a ranked row starts a track, so a tap on a partly-clipped row
  // can nudge it into view. Distinct from a step or a reopen: a tap reveals only
  // when the row is clipped, and only the minimal distance, never realigning a
  // row already in view.
  const [tapSignal, setTapSignal] = useState(0);

  const prevSnapRef = useRef(snap);
  const prevSignalRef = useRef(scrollSignal);
  const prevFocusRef = useRef(consumedFocusNonce);
  const prevStepRef = useRef(stepSignal);
  const prevTapRef = useRef(tapSignal);
  const prevListKeyRef = useRef(listKey);
  const prevMountKeyRef = useRef(listMountKey);

  useEffect(() => {
    const wasMin = prevSnapRef.current === 'closed' || prevSnapRef.current === 'hidden';
    const signalChanged =
      prevSignalRef.current !== scrollSignal || prevFocusRef.current !== consumedFocusNonce;
    const stepChanged = prevStepRef.current !== stepSignal;
    const tapped = prevTapRef.current !== tapSignal;
    prevTapRef.current = tapSignal;
    // A mode switch keeps the mount and moves only the diff; a country or chart
    // change remounts the whole list. Both change listKey, only the second
    // changes the mount key, so the two are told apart by which changed.
    const listSwapped = prevListKeyRef.current !== listKey;
    const remounted = prevMountKeyRef.current !== listMountKey;
    const modeSwitched = listSwapped && !remounted;
    prevSnapRef.current = snap;
    prevListKeyRef.current = listKey;
    prevMountKeyRef.current = listMountKey;
    // Hold both asks while another chart's track plays, the same idiom as the
    // focus nonce above: a reopen tap and an end-of-chart roll each land their
    // signal a render before the route swaps the displayed country over, so
    // consuming one now would leave the pass where the two finally align with
    // nothing to act on. The reopen would need a second tap; the roll would
    // never reveal the row it just landed on. Every other bail still consumes
    // both, so a held ask can't outlive its own change and fire against a later
    // unrelated one.
    if (!otherChartPlaying) {
      prevSignalRef.current = scrollSignal;
      prevFocusRef.current = consumedFocusNonce;
      prevStepRef.current = stepSignal;
    }
    if (snap === 'closed' || snap === 'hidden') return;
    if (currentTrackRank === null) return;
    // The now-playing row only exists in the displayed list when the playing
    // chart is the one on screen. Ranks repeat across charts, so a mismatch
    // would scroll to an unrelated row of the browsed chart; skip until they
    // align (null = nothing playing, already handled above).
    if (otherChartPlaying) return;
    // Reveal the row on an INDIRECT change only: a reopen (raised from
    // minimized, or a mini-player tap that bumped the signal), or a skip /
    // auto-advance (a bumped step). A DIRECT tap changes the rank with no step,
    // and the tapped item is already under the finger, so the list never yanks
    // to it (which for the gem hero would scroll to its ranked-row duplicate).
    // A step to an already-visible neighbour still holds, gated below.
    const isReopen = wasMin || signalChanged;
    // A mode switch re-ranks the whole list under a still-playing track, which
    // at peek can carry the playing row off screen, so a swapped list reveals it
    // again. Reached only while the playing chart is on screen, so this fires for
    // a mode change or an arrival onto that chart, never for browsing away; the
    // visibility gate below still spares an already-visible row.
    if (!isReopen && !stepChanged && !listSwapped && !tapped) return;

    const scrollToRow = () => {
      const ol = olRef.current;
      const el = ol?.querySelector<HTMLElement>(`[data-rank="${currentTrackRank}"]`);
      if (!ol || !el) return;
      if (!isReopen && isRowFullyVisible(el, ol)) return;
      el.scrollIntoView({
        // A tap only clears the clip, so it settles the row to the nearest edge;
        // an indirect reveal centres it (or tops it at peek) to bring context.
        block: tapped ? 'nearest' : snap === 'peek' ? 'start' : 'center',
        behavior: preferredScrollBehavior(),
      });
    };

    // A mode switch collapses and opens rows over ROW_COLLAPSE_MS, so measuring
    // before that settles reads a layout still in motion and the row drifts off
    // after landing; wait for it to finish. Otherwise one frame so the new
    // snap/country is in the DOM before the query, a second when the list
    // remounted, whose layout settles a frame after the row exists.
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitFrames = (n: number, run: () => void) => {
      frame = requestAnimationFrame(n <= 1 ? run : () => waitFrames(n - 1, run));
    };
    if (modeSwitched && !reducedMotion) {
      timer = setTimeout(scrollToRow, ROW_COLLAPSE_MS);
    } else {
      // No collapse to wait out under reduced motion, where the rows change at
      // once, so the reveal need not hold for an animation that never runs.
      waitFrames(remounted ? 2 : 1, scrollToRow);
    }
    return () => {
      cancelAnimationFrame(frame);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [
    snap,
    currentTrackRank,
    scrollSignal,
    consumedFocusNonce,
    stepSignal,
    tapSignal,
    listKey,
    listMountKey,
    reducedMotion,
    otherChartPlaying,
  ]);

  return (
    // Rendered in place, not portaled: the sheet must be in the server HTML so
    // it (not the client-only globe) anchors first paint. Safe because it is a
    // fixed overlay after the globe layer with no clipping or transformed
    // ancestor; restore a portal if an ancestor ever gains overflow/transform.
    // A plain <section>, not a Radix Dialog: Dialog's FocusScope hardcodes a Tab
    // loop with no opt-out even at modal={false}, trapping keyboard and SR-focus
    // users in the sheet. Only Dialog.Title semantics and Escape-to-collapse
    // were ever used; both are reproduced here without the trap.
    <section
      ref={sheetRef}
      aria-labelledby="chart-sheet-title"
      data-snap={snap}
      data-testid="chart-sheet"
      inert={snap === 'hidden'}
      onPointerDown={handlePointerDown}
      onClickCapture={swallowClickAfterDrag}
      style={{
        ...(hasMiniPlayer ? SHEET_STYLE_WITH_MINI : SHEET_STYLE_NO_MINI),
        transform: `translateY(${SNAP_Y[initialSnap]})`,
        willChange: 'transform',
      }}
      // Explicit z so the globe cues stack around the sheet: the edge chevrons sit
      // below it and the skip flash above. Stays under the mini-player (z-50) and
      // the tour overlay (z-60).
      className="group fixed inset-x-0 z-20 flex flex-col rounded-t-2xl border-t border-fg-1/10 bg-void text-fg-1 shadow-sheet"
    >
      <div className="shrink-0 touch-none">
        {/* The pill stays 48 by 6; the pseudo-element widens the target across
            the strip between the sheet's top edge and the title. */}
        <PillButton
          ref={gripRef}
          onClick={handleToggle}
          aria-label={snap === 'full' ? 'Collapse chart' : 'Expand chart'}
          aria-expanded={snap === 'full'}
          className="relative mx-auto mt-3 mb-2 block h-1.5 w-12 bg-fg-1/15 before:absolute before:-inset-x-12 before:-top-3 before:-bottom-2"
        />
        <h2 id="chart-sheet-title" className="px-6 pb-2 text-h3 font-semibold">
          {country.name}
        </h2>
        <div ref={railRef} inert={closed && offscreen.rail}>
          <ChartRail
            countryCode={countryCode}
            playlists={country.playlists ?? []}
            current={chart.ref}
            pending={chart.pending}
            failed={chart.failed}
            onOpen={chart.open}
          />
        </div>
        {/* Only the songs axis bakes a spread per track, so only its chart can
              be read either way; a playlist chart has one reading and no toggle.
              Kept mounted while it leaves, a removed row having nothing to
              collapse; 1fr to 0fr because auto heights do not animate. */}
        <div
          ref={tabsRef}
          data-gone={!onSongsChart || undefined}
          // Out of reach as well as out of sight while it is gone: it stays in
          // the tree only so it can collapse, and a control nobody can see must
          // not still answer to a keyboard or a screen reader.
          aria-hidden={!onSongsChart || undefined}
          inert={!onSongsChart || (closed && offscreen.tabs)}
          className="grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-(--dur-base) ease-spring data-[gone]:grid-rows-[0fr] data-[gone]:opacity-0 motion-reduce:transition-none"
        >
          <div className="min-h-0 overflow-hidden">
            <ModeTabs current={mode} waiting={waitingMode} onOpen={openMode} />
          </div>
        </div>
      </div>
      {/* Native list scroll is enabled only at full (touch-pan-y); at the
          partial snaps a vertical drag drives the sheet instead, so the list
          is touch-none there. */}
      <ol
        // The panel the chart rail's tabs control, but only where a rail
        // rendered: a panel with no tabs would announce a relationship that is
        // not there. Focusable so one tab off the rail lands on the list itself
        // rather than on whichever control happens to come first.
        id={hasRail ? CHART_PANEL_ID : undefined}
        role={hasRail ? 'tabpanel' : undefined}
        aria-labelledby={hasRail ? chartTabId(chart.ref) : undefined}
        tabIndex={hasRail ? 0 : undefined}
        key={listMountKey}
        ref={olRef}
        inert={minimized}
        data-peek={(snap === 'peek' && !isDragging) || undefined}
        // The chart on screen is on its way out; its rows recede and breathe
        // until the next one lands, or until a failed read leaves it in place.
        data-chart-waiting={chart.pending !== null || waitingMode !== null || undefined}
        data-rows-entering={rowsEntering || undefined}
        // The peek clamp sizes the list against the header above it, so it has
        // to know whether a rail and a mode row are there. Declared rather than
        // measured: each is one row of fixed height.
        style={
          {
            '--rail-h': hasRail ? '46px' : '0px',
            '--mode-h': onSongsChart ? '45px' : '0px',
          } as CSSProperties
        }
        className="chart-list min-h-0 flex-1 touch-none [scrollbar-width:none] overflow-y-auto overscroll-y-contain px-4 pt-2 pb-12 focus-ring [--focus-ring-offset:-2px] [-ms-overflow-style:none] group-data-[snap=full]:touch-pan-y data-[peek]:max-h-[calc(35dvh-62px-var(--rail-h)-var(--mode-h))] [&::-webkit-scrollbar]:hidden"
      >
        {gemSelection ? (
          <li
            // Only here has no gem, so on a switch into it the card folds away
            // like the rows it sits above: grid-rows 1fr to 0fr because its
            // height is tall and not fixed, unlike a row's capped collapse. Out
            // of reach as well as out of sight once folded. The --dur-base below
            // mirrors ROW_COLLAPSE_MS, which the reveal waits on to measure a
            // settled list.
            data-gem-gone={onlyHereMode || undefined}
            aria-hidden={onlyHereMode || undefined}
            inert={onlyHereMode || reading}
            className="grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-(--dur-base) data-[gem-gone]:grid-rows-[0fr] data-[gem-gone]:opacity-0 motion-reduce:transition-none"
          >
            <div
              // Recede with the rest of the list while a track's card is focused,
              // so its play / commentary can't fire mid-read. Min-height-0 lets
              // the grid row above collapse it to nothing.
              className={`min-h-0 overflow-hidden ${
                reading
                  ? 'pointer-events-none opacity-40 transition-opacity duration-(--dur-base) motion-reduce:transition-none'
                  : ''
              }`}
            >
              <GemCard
                track={gemSelection.gem}
                tier={gemSelection.tier}
                countryCode={countryCode}
              />
            </div>
          </li>
        ) : null}
        {modeIsEmpty ? (
          <ModeEmpty
            countryName={country.name}
            // The first as the rail orders them, which is the storefront's own
            // ranking, so the offer is the one the rail leads with too.
            playlist={country.playlists?.[0] ?? null}
            onOpenPlaylist={chart.open}
          />
        ) : null}
        {displayRows.map(({ track, transition }, index) => (
          <TrackRow
            key={track.rank}
            track={track}
            enterIndex={index}
            countryCode={countryCode}
            chartRef={chart.ref}
            mode={mode}
            transition={transition}
            isHintTarget={track.rank === hintRank}
            focused={track.rank === focusedRank}
            dimmed={reading && track.rank !== focusedRank}
            onOpenCommentary={(source) => {
              setFoundRank(source === 'find' ? track.rank : null);
              setFocusedRank(track.rank);
            }}
            onCloseCommentary={() => setFocusedRank(null)}
            onPlay={() => setTapSignal((n) => n + 1)}
          />
        ))}
        {countsMissing ? (
          <li className="px-2 py-6 text-center text-small text-fg-3" role="status">
            Only here is temporarily unavailable.
          </li>
        ) : null}
        {tailUnread ? <TailUnread /> : null}
        {tailReachable ? (
          <li
            ref={tailSentinelRef}
            data-testid="chart-tail-sentinel"
            aria-hidden
            className="h-px"
          />
        ) : null}
      </ol>
    </section>
  );
}
