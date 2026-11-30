'use client';

import { useStore } from 'zustand';

import { tourBridge } from '@/lib/tour-bridge';

// Whether a cue that must not compete with the tour may show: this visit's tour
// run has ended, or none was owed. The server renders it shut, the same value
// the client starts from, so hydration matches.
export function useTourGateOpen(): boolean {
  return useStore(tourBridge, (s) => s.tourDone);
}
