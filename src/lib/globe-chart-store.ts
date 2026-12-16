import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

import { DEFAULT_CHART_MODE, type ChartMode } from './chart-mode';
import type { ChartRef } from './chart-ref';

// Couples the two independent client trees that the URL can't: the globe
// (a fixed backdrop in the layout) and the chart sheet (page children). Read
// mode and "a landing happened" aren't shareable state, so they don't belong
// in the URL. A module singleton, not a provider store, because this is app-global
// client-only UI state with no request scope, and the globe lives outside the
// audio provider anyway.
// A drag or fling the user released, a tap step, or anything else: a followed
// URL, a list pick, a roll, or an interrupted touch snapping back.
export type SettleVia = 'drag' | 'step' | 'external';

export interface GlobeChartState {
  // The resolved country the globe centers on. The country URL is the shareable
  // mirror, but a layout component's useSearchParams is frozen to its first
  // value (it never re-renders on a client-side replaceState), so the globe
  // can't read the URL back. The chart, a page child, resolves the country (URL or the
  // landing roll) and publishes it here; the globe reads it across the layout seam.
  selectedCountry: string | null;
  previewCountry: string | null;
  // The sheet is at full, covering the globe: the controller suspends its spin
  // so a leftover fling can't settle a new country out from under the reader.
  readMode: boolean;
  // Monotonic counter the globe bumps on every settle. The chart diffs it to
  // raise a dismissed sheet, so re-landing on the same country still raises
  // (a plain country diff would miss that).
  settleSignal: number;
  // What the most recent settle came from, and whether it moved to a new
  // country. The teaching cues read it: a drag landing teaches the tour's drag
  // beat, and a step retires the edge chevrons.
  lastSettle: { via: SettleVia; changed: boolean };
  // The songs-chart mode (most played / only here) the chart is reading in. The
  // URL is its shareable mirror, but the globe writes that URL on every settle
  // and a layout backdrop can't read the query back, so the chart publishes the
  // mode here for the globe to carry through a landing rather than drop it.
  chartMode: ChartMode;
  // Monotonic counter a "surprise me" button bumps to fling the globe to a
  // random country. The pick lives in the globe (where the anti-repeat `visited`
  // set does), so the button can't run it directly; it signals across this seam
  // and the globe draws and settles like any other landing.
  shuffleSignal: number;
  // Per-session anti-repeat memory behind every fairness draw (fling snap,
  // shuffle, end-of-chart roll); resets on reload. The globe writes it on each
  // landing. It lives here rather than in the globe tree because the chart
  // draws from it too: an end-of-chart roll picks its country with the same
  // visited-weighting a shuffle uses.
  visited: ReadonlySet<string>;
  // The countries whose entry has tracks, the pool a shuffle and an
  // end-of-chart roll draw from so neither lands where nothing can play. The
  // chart publishes it because the chart file never reaches the layout-backdrop
  // globe. Empty until the charts load, which a draw reads as every country.
  drawableCodes: readonly string[];
  pickerCharts: ReadonlyMap<string, ChartRef> | null;
  // The country a shuffle just drew, set by the globe when it lands one. The
  // screen-reader announcement and the landing's playback both key on this
  // rather than on the next selectedCountry change, so a selection from another
  // source (a fling settling, a list pick) can't be mistaken for this shuffle's
  // result and no other route sounds. `nonce` re-fires both even if a later
  // shuffle repeats the country.
  shuffleLanded: { code: string; nonce: number } | null;
  setSelectedCountry: (code: string | null) => void;
  setPreviewCountry: (code: string | null) => void;
  setVisited: (visited: ReadonlySet<string>) => void;
  setDrawableCodes: (codes: readonly string[]) => void;
  setPickerCharts: (charts: ReadonlyMap<string, ChartRef>) => void;
  setReadMode: (readMode: boolean) => void;
  setChartMode: (mode: ChartMode) => void;
  signalSettle: (via: SettleVia, changed: boolean) => void;
  requestShuffle: () => void;
  // Land a shuffle draw: move the globe and record the landing to announce.
  shuffleTo: (code: string) => void;
}

export const globeChartStore = createStore<GlobeChartState>()((set) => ({
  selectedCountry: null,
  previewCountry: null,
  readMode: false,
  settleSignal: 0,
  lastSettle: { via: 'external', changed: false },
  chartMode: DEFAULT_CHART_MODE,
  visited: new Set<string>(),
  drawableCodes: [],
  pickerCharts: null,
  shuffleSignal: 0,
  shuffleLanded: null,
  setSelectedCountry: (selectedCountry) => set({ selectedCountry }),
  setPreviewCountry: (previewCountry) => set({ previewCountry }),
  setVisited: (visited) => set({ visited }),
  setDrawableCodes: (drawableCodes) => set({ drawableCodes }),
  setPickerCharts: (pickerCharts) => set({ pickerCharts }),
  setReadMode: (readMode) => set({ readMode }),
  setChartMode: (chartMode) => set({ chartMode }),
  signalSettle: (via, changed) =>
    set((state) => ({
      settleSignal: state.settleSignal + 1,
      lastSettle: { via, changed },
    })),
  requestShuffle: () => set((state) => ({ shuffleSignal: state.shuffleSignal + 1 })),
  shuffleTo: (code) =>
    set((state) => ({
      selectedCountry: code,
      shuffleLanded: { code, nonce: (state.shuffleLanded?.nonce ?? 0) + 1 },
    })),
}));

export function useGlobeChart<T>(selector: (state: GlobeChartState) => T): T {
  return useStore(globeChartStore, selector);
}
