import { createStore } from 'zustand/vanilla';

export interface TourBridgeState {
  // The globe canvas is live. Gates the first-run tour so it appears only once
  // the globe is on screen.
  globeReady: boolean;
  setGlobeReady: (ready: boolean) => void;
  // This visit's tour run is over, or none was owed. The contextual cues wait on
  // this, so they never compete with the tour on screen. False until the tour
  // host decides, which keeps every cue shut before the tour can appear.
  tourDone: boolean;
  setTourDone: (done: boolean) => void;
  // The country list is open. The tour hides under it and counts the opening
  // as performing the list beat.
  countryListOpen: boolean;
  setCountryListOpen: (open: boolean) => void;
}

export function createTourBridge() {
  return createStore<TourBridgeState>()((set) => ({
    globeReady: false,
    setGlobeReady: (ready) => set({ globeReady: ready }),
    tourDone: false,
    setTourDone: (done) => set({ tourDone: done }),
    countryListOpen: false,
    setCountryListOpen: (open) => set({ countryListOpen: open }),
  }));
}

// Module singleton: the globe canvas and the UI are sibling React subtrees with
// no shared provider, so a process-wide store is the only object both can
// import. The audio store is provider-scoped and cannot bridge them.
export const tourBridge = createTourBridge();
