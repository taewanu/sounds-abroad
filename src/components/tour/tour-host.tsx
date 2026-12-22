'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useStore } from 'zustand';

import type { SnapState } from '@/components/chart-sheet/sheet';
import { tuning } from '@/components/globe/phone-tuning';
import { isTap } from '@/components/globe/tap-detect';
import { ESCAPE_LAYER, useEscapeLayer } from '@/components/use-escape-layer';
import { globeChartStore, useGlobeChart } from '@/lib/globe-chart-store';
import { tourBridge } from '@/lib/tour-bridge';

import { decideShow, recordLearned, recordShown } from './teaching-record';
import { TourOverlay } from './tour-overlay';
import { readRecord, removeAbandonedKeys, writeRecord } from './tour-record-store';
import {
  currentBeat,
  initialTourState,
  learnedSoFar,
  type TeachBeat,
  tourReducer,
} from './tour-step';
import { useTourAnchor } from './use-tour-anchor';

export interface TourHostProps {
  // Observed from ChartScreenInner. The sheet snap and the previewing track's
  // identity drive the sheet and track beats; the drag and list beats read the
  // stores directly.
  snap: SnapState;
  // A key for the previewing track (its preview URL), or null when nothing
  // plays. A key, not a boolean, so the audio beat can baseline what was already
  // playing on entry and complete only on a fresh preview, never on a track from
  // before the beat.
  currentTrackKey: string | null;
}

// Gate only. Runs once the globe is live and the record says there is still
// something to teach, then hands off to the runner, which owns the step machine.
export function TourHost({ snap, currentTrackKey }: TourHostProps) {
  const globeStatus = useStore(tourBridge, (s) => s.globeStatus);
  const setTourDone = useStore(tourBridge, (s) => s.setTourDone);
  // Decided once, from the record as it stood at mount (before this appearance is
  // counted): which un-learned beats to run this launch, or nothing.
  const [decision] = useState(() => decideShow(readRecord()));
  const [done, setDone] = useState(false);

  const handleDone = useCallback(() => setDone(true), []);

  useEffect(() => {
    removeAbandonedKeys();
  }, []);

  // Opens the contextual cues' gate the moment this visit's run ends, or at
  // once when none can run, so no cue waits on a later visit's tour.
  const calibrating = useStore(tuning, (s) => s.active);
  const visitDone = calibrating || !decision.show || done || globeStatus === 'unavailable';
  useEffect(() => {
    setTourDone(visitDone);
  }, [visitDone, setTourDone]);

  const active = globeStatus === 'ready' && !visitDone;
  if (!active) return null;
  return (
    <TourRunner
      beats={decision.beats}
      snap={snap}
      currentTrackKey={currentTrackKey}
      onDone={handleDone}
    />
  );
}

interface TourRunnerProps extends TourHostProps {
  beats: TeachBeat[];
  onDone: () => void;
}

function TourRunner({ beats, snap, currentTrackKey, onDone }: TourRunnerProps) {
  const [state, dispatch] = useReducer(tourReducer, beats, initialTourState);
  const beat = currentBeat(state);
  const listOpen = useStore(tourBridge, (s) => s.countryListOpen);

  // Count this appearance once, at show time, so the two-appearance cap holds
  // even if the user leaves mid-tour.
  const [shows] = useState(() => recordShown(readRecord()).shows);

  // Persist the run's progress on every transition: the beats performed become
  // learned, and an X latches dismissed. Folding into the latest record keeps
  // what was learned outside the tour, and a mid-tour close keeps what was
  // learned in it.
  useEffect(() => {
    writeRecord(
      recordLearned(
        { ...readRecord(), shows },
        { learned: learnedSoFar(state), dismissedByX: state.dismissed },
      ),
    );
  }, [state, shows]);

  // The drag beat: hide the demo hand the instant the user grabs the globe (a
  // drag is starting), not when it settles seconds later. The hand is a "do this" cue;
  // once they're doing it, it's in the way. A grab that settles back without
  // travelling brings the hand back (the settle reset below), so a stray tap
  // doesn't strand them with no hint and no Next.
  const [engaged, setEngaged] = useState(false);
  useEffect(() => {
    if (beat !== 'drag') return;
    const onDown = (e: PointerEvent) => {
      const target = e.target;
      if (e.button !== 0 || press || !(target instanceof HTMLCanvasElement)) return;
      // Engage on a globe grab, not on the other interactive surfaces in view:
      // a tap on the badge, the X, or the peek sheet isn't the user dragging.
      if (target?.closest('[data-testid="tour-badge"], [data-testid="chart-sheet"]')) return;
      press = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, dragging: false };
      setEngaged(true);
    };
    let press: { pointerId: number; x: number; y: number; dragging: boolean } | null = null;
    const onMove = (e: PointerEvent) => {
      if (
        !press ||
        press.pointerId !== e.pointerId ||
        press.dragging ||
        globeChartStore.getState().readMode
      )
        return;
      press.dragging = !isTap(press, { x: e.clientX, y: e.clientY });
    };
    const onEnd = (e: PointerEvent) => {
      if (!press || press.pointerId !== e.pointerId) return;
      // Clicking the selected country emits no landing to restore the hand.
      if (
        e.type === 'pointercancel' ||
        globeChartStore.getState().readMode ||
        (!press.dragging && isTap(press, { x: e.clientX, y: e.clientY }))
      )
        setEngaged(false);
      press = null;
    };
    window.addEventListener('pointerdown', onDown, {
      capture: true,
      passive: true,
    });
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
    };
  }, [beat]);

  // A settle ends the spin. A drag that landed somewhere new performs the drag
  // beat; a step or a list pick moved the country but is not the drag taught.
  // Any other settle re-arms the hand, so a stray tap doesn't strand the user
  // with no hint. Ref-gated so the mount value and dep-only re-runs don't act.
  const settleSignal = useGlobeChart((s) => s.settleSignal);
  const prevSettleRef = useRef(settleSignal);
  useEffect(() => {
    if (settleSignal === prevSettleRef.current) return;
    prevSettleRef.current = settleSignal;
    setEngaged(false);
    const { via, changed } = globeChartStore.getState().lastSettle;
    if (via === 'drag' && changed) dispatch({ type: 'DRAGGED' });
  }, [settleSignal]);

  // The list beat completes when the user opens the country list.
  useEffect(() => {
    if (listOpen) dispatch({ type: 'LIST_OPENED' });
  }, [listOpen]);

  // The track beat: hold the track glow until the sheet finishes rising. The sheet
  // slides to full via a transform transition; anchoring the spotlight to a row
  // mid-slide drags the glow up with it. Gate on the sheet's transform
  // transitionend (with a timeout fallback if it never fires) so the glow only
  // appears once the row is at rest.
  // Starts false and only ever flips true (below); audio is entered at most once
  // per run and never needs resetting back to false.
  const [sheetSettled, setSheetSettled] = useState(false);
  useEffect(() => {
    if (beat !== 'tap-track') return;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setSheetSettled(true);
    };
    const onEnd = (e: TransitionEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.propertyName === 'transform' && target?.getAttribute('data-testid') === 'chart-sheet') {
        finish();
      }
    };
    window.addEventListener('transitionend', onEnd, true);
    const fallback = window.setTimeout(finish, 420);
    return () => {
      window.removeEventListener('transitionend', onEnd, true);
      window.clearTimeout(fallback);
    };
  }, [beat]);

  // The sheet beat advances when the user pulls the sheet to full; the track
  // beat when a track starts. Both observe, never drive. Show, don't tell.
  useEffect(() => {
    if (beat === 'pull-sheet' && snap === 'full') {
      dispatch({ type: 'SHEET_OPENED' });
    }
  }, [snap, beat]);

  // The track beat baselines whatever is already previewing when it opens, so a
  // track played earlier (even an accidental tap in an earlier beat) never skips
  // the "tap a track" teaching. Only a fresh preview started during the beat
  // advances. Mirrors the gesture beat's baseline snapshot above.
  const audioBaselineRef = useRef<string | null>(null);
  const audioArmedRef = useRef(false);
  useEffect(() => {
    if (beat !== 'tap-track') return;
    if (!audioArmedRef.current) {
      audioArmedRef.current = true;
      audioBaselineRef.current = currentTrackKey;
      return;
    }
    if (currentTrackKey !== null && currentTrackKey !== audioBaselineRef.current) {
      dispatch({ type: 'TRACK_PREVIEWED' });
    }
  }, [currentTrackKey, beat]);

  // The tour steps aside while the country list is open: its dim would cover
  // the list, and Escape belongs to the list. Likewise for the list beat at
  // sheet full, where the sheet hides the country button it points at.
  const hidden = listOpen || (beat === 'list' && snap === 'full');

  // Escape dismisses from any beat (latches dismissed).
  useEscapeLayer(beat !== 'done' && !hidden, ESCAPE_LAYER.tour, () => dispatch({ type: 'SKIP' }));

  useEffect(() => {
    if (beat === 'done') onDone();
  }, [beat, onDone]);

  // The list beat frames the country button, the sheet beat the whole sheet,
  // and the track beat the first track row (the thing to tap), selected by its
  // rank attribute so it needs no id of its own.
  const targetSelector =
    beat === 'list'
      ? '[data-testid="country-toggle-region"] button'
      : beat === 'pull-sheet'
        ? '[data-testid="chart-sheet"]'
        : beat === 'tap-track'
          ? '[data-testid="chart-sheet"] li[data-rank="1"]'
          : null;
  // `snap` as the watch value: the sheet slides between snaps via transform,
  // which moves the spotlight target without resizing it.
  const anchor = useTourAnchor(targetSelector, snap);

  // The track beat withholds its spotlight until the sheet has settled (above);
  // every other beat shows it as soon as it's measured.
  const spotlightReady = beat !== 'tap-track' || sheetSettled;

  if (beat === 'done' || hidden) return null;
  return (
    <TourOverlay
      beat={beat}
      spotlight={spotlightReady ? (anchor?.rect ?? null) : null}
      spotlightRadius={anchor?.radius ?? 0}
      hideFlickHint={engaged}
      onSkip={() => dispatch({ type: 'SKIP' })}
    />
  );
}
