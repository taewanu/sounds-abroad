'use client';

import { useSyncExternalStore } from 'react';
import { useStore } from 'zustand';

import { SNAP_Y_PCT, type SnapState } from '@/components/chart-sheet/sheet';
import { ChevronsRightIcon } from '@/components/icons/chevrons-right';
import { hasDragged, stepCueOwed } from '@/components/tour/teaching-record';
import {
  readRecord as readTourRecord,
  subscribeRecord as subscribeTourRecord,
} from '@/components/tour/tour-record-store';
import { useTourGateOpen } from '@/components/tour/use-tour-gate-open';
import { useCoarsePointer } from '@/components/use-coarse-pointer';
import { tourBridge } from '@/lib/tour-bridge';

import { readRecord, subscribeRecord } from './edge-hint-record';

// SSR can't read either record; defaulting to "used" and "not dragged" keeps the
// cue hidden until the client confirms it is owed, so it can only appear, never
// flash and vanish for a user who already steps.
const readUsed = () => readRecord().used;
const serverUsed = () => true;
const readDragged = () => hasDragged(readTourRecord());
const serverDragged = () => false;

// Faint directional chevrons at both globe margins: a standing reminder that
// tapping either half steps one country west or east. Touch-primary devices only,
// since the gesture model is designed for touch and a pointer already gets the
// hovered country's border. Hidden at sheet full, where the sheet covers the
// globe and read mode refuses presses. Pointer-transparent and below the sheet,
// so it reads as part of the globe backdrop, not chrome.
export function EdgeChevrons({ sheetSnap }: { sheetSnap: SnapState }) {
  const stepUsed = useSyncExternalStore(subscribeRecord, readUsed, serverUsed);
  const dragged = useSyncExternalStore(subscribeTourRecord, readDragged, serverDragged);
  const tourDone = useTourGateOpen();
  const coarsePointer = useCoarsePointer();
  const globeUnavailable = useStore(tourBridge, (s) => s.globeStatus === 'unavailable');

  if (
    globeUnavailable ||
    !stepCueOwed({ tourDone, dragged, stepUsed }) ||
    sheetSnap === 'full' ||
    !coarsePointer
  )
    return null;

  return (
    <div
      aria-hidden
      data-testid="edge-chevrons"
      style={{
        // Bottom tracks the sheet so the pair centers on the visible globe,
        // the same placement math as the skip flash.
        bottom: `${100 - SNAP_Y_PCT[sheetSnap]}%`,
      }}
      className="pointer-events-none fixed top-0 right-0 left-0 z-10 flex items-center justify-between px-3"
    >
      <span className="edge-chevron">
        <ChevronsRightIcon className="h-7 w-7 -scale-x-100" />
      </span>
      <span className="edge-chevron">
        <ChevronsRightIcon className="h-7 w-7" />
      </span>
    </div>
  );
}
