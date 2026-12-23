import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { CountrySelector } from '@/components/country-selector';
import { VolumeControl } from '@/components/volume-control';
import { COUNTRY_KR, COUNTRY_US } from '@/lib/__fixtures__';
import type { AudioEngine } from '@/lib/audio-engine';
import { createAudioStore } from '@/lib/audio-store';
import { SONGS_CHART } from '@/lib/chart-ref';
import type { Country } from '@/lib/chart-schema';
import { selectGem } from '@/lib/select-gem';
import { AudioStoreContext, AudioStoreProvider } from '@/providers/audio-store-provider';

import { ChartSheet, SNAP_Y_PCT, type SnapState } from './sheet';
import type { ChartTracksState } from './use-chart-tracks';
import { ROW_COLLAPSE_MS } from './use-row-transitions';

const trackEvent = vi.hoisted(() => vi.fn());
vi.mock('@/lib/analytics', () => ({ track: trackEvent }));

function makeMockAudio(): AudioEngine {
  return {
    src: '',
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    volumeAdjustable: true,
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
}

// The scroll is deferred by rAF: one frame to let the DOM catch up, a second
// when the list remounted onto a new country.
async function frames(count: number) {
  for (let i = 0; i < count; i++) {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  }
}

function setScrollTop(el: Element, value: number) {
  Object.defineProperty(el, 'scrollTop', { value, configurable: true });
}

const originalScrollIntoView = Element.prototype.scrollIntoView;
const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;

afterEach(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
  Element.prototype.getBoundingClientRect = originalGetBoundingClientRect;
});

// jsdom has no layout, so reveal-only's visibility check reads all-zero rects.
// Stub the vertical bounds the check compares: the <ol> is the viewport, and any
// row is placed relative to it to force the fully-visible / clipped branch.
function rect(top: number, bottom: number): DOMRect {
  return {
    top,
    bottom,
    left: 0,
    right: 0,
    width: 0,
    height: bottom - top,
    x: 0,
    y: top,
    toJSON: () => ({}),
  };
}

function stubRects(viewport: DOMRect, row: DOMRect) {
  Element.prototype.getBoundingClientRect = function () {
    if (this.tagName === 'OL') return viewport;
    if (this.hasAttribute('data-rank')) return row;
    return rect(0, 0);
  };
}

// A chart state pinned to the songs axis: these tests predate the chart rail and
// assert list, drag, and scroll behaviour that is the same on any chart.
function staticChart(country: Country): ChartTracksState {
  return {
    ref: SONGS_CHART,
    tracks: country.tracks,
    pending: null,
    failed: new Set(),
    open: () => {},
    peek: () => null,
    read: async () => [],
    tail: null,
    tailPending: false,
    tailFailed: false,
    readTail: () => {},
    peekTail: () => null,
    awaitTail: async () => null,
  };
}

// A songs chart carrying one exclusive track (spread 1) among shared ones, so a
// mode switch re-ranks it: Only here lists it near the top, Most played pushes
// it down behind the shared rows. Rendered at peek with that track playing on
// the chart shown, the setup the mode-switch reveal turns on.
const SPREAD_COUNTRY: Country = {
  name: 'Testland',
  valid: true,
  tracks: [
    { ...COUNTRY_KR.tracks[0], rank: 1, spread: 9 },
    { ...COUNTRY_KR.tracks[1], rank: 2, spread: 4 },
    { ...COUNTRY_KR.tracks[2], rank: 3, spread: 1 },
  ],
};

function playingAtPeek(mode: 'most_played' | 'only_here') {
  return (
    <AudioStoreProvider>
      <ChartSheet
        country={SPREAD_COUNTRY}
        chart={staticChart(SPREAD_COUNTRY)}
        countryCode="kr"
        mode={mode}
        onModeChange={vi.fn()}
        snap="peek"
        onSnapChange={vi.fn()}
        currentCountryCode="kr"
        currentChartRef={SONGS_CHART}
        currentTrackRank={3}
      />
    </AudioStoreProvider>
  );
}

// The ranked row's play button for a track, not the gem card's: the gem
// duplicates one track's name, so a bare name query can match two buttons.
function playButtonFor(track: { name: string; artist: string }) {
  const list = document.querySelector('ol');
  if (!list) throw new Error('the track list has not rendered');
  return within(list).getByRole('button', {
    name: `Play preview of ${track.name} by ${track.artist}`,
  });
}

function renderAtPeek(country: Country, currentTrackRank: number) {
  const store = createAudioStore(() => makeMockAudio());
  return render(
    <AudioStoreContext.Provider value={store}>
      <ChartSheet
        country={country}
        chart={staticChart(country)}
        countryCode="kr"
        mode="most_played"
        onModeChange={vi.fn()}
        snap="peek"
        onSnapChange={vi.fn()}
        currentCountryCode="kr"
        currentChartRef={SONGS_CHART}
        currentTrackRank={currentTrackRank}
      />
    </AudioStoreContext.Provider>,
  );
}

function renderSheet(
  snap: SnapState,
  { country = COUNTRY_KR, alongside }: { country?: Country; alongside?: ReactNode } = {},
) {
  const onSnapChange = vi.fn();
  const store = createAudioStore(() => makeMockAudio());
  const sheetAt = (s: SnapState) => (
    <AudioStoreContext.Provider value={store}>
      <ChartSheet
        country={country}
        chart={staticChart(country)}
        countryCode="kr"
        mode="most_played"
        onModeChange={() => {}}
        snap={s}
        onSnapChange={onSnapChange}
      />
      {alongside}
    </AudioStoreContext.Provider>
  );
  const utils = render(sheetAt(snap));
  const setSnap = (s: SnapState) => utils.rerender(sheetAt(s));
  return { ...utils, onSnapChange, store, setSnap };
}

function preferReducedMotion() {
  return vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('reduce'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

// Drag the body with a mouse pointer: press, cross the threshold, drag, release.
// The first move both crosses the threshold and baselines the drag at that
// point, so a second move supplies the actual travel.
function dragBody(target: Element, fromY: number, toY: number) {
  fireEvent.pointerDown(target, { clientY: fromY, pointerType: 'mouse' });
  fireEvent.pointerMove(window, { clientY: fromY + (toY > fromY ? 6 : -6) });
  fireEvent.pointerMove(window, { clientY: toY });
  fireEvent.pointerUp(window);
}

// The touch handlers are attached natively (non-passive), so dispatch raw touch
// events. jsdom models neither native scroll nor layout, but the hand-off branch
// (list at scrollTop <= 0 while still pulling down) is plain logic: scrollTop is
// mocked via setScrollTop and height falls back to window.innerHeight. The real
// scroll and the gesture feel are device-verified.
function dispatchTouch(target: Element, type: string, clientY: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', {
    value: [{ clientY }],
    configurable: true,
  });
  target.dispatchEvent(event);
}

describe('ChartSheet', () => {
  test('renders each track in the country', () => {
    renderSheet('peek');

    // getAllByText, not getByText: the gem card duplicates one track's name
    // and artist above the ranked list, so that track's text renders twice.
    for (const track of COUNTRY_KR.tracks) {
      expect(screen.getAllByText(track.name).length).toBeGreaterThan(0);
      expect(screen.getAllByText(track.artist).length).toBeGreaterThan(0);
    }
  });

  test('renders the country name as the sheet title', () => {
    renderSheet('peek');

    expect(screen.getByText(COUNTRY_KR.name)).toBeDefined();
  });

  test('labels the sheet region with its title', () => {
    renderSheet('peek');

    const sheet = screen.getByTestId('chart-sheet');
    const labelId = sheet.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId as string)?.textContent).toBe(COUNTRY_KR.name);
  });

  // The sheet must not autofocus its own controls on mount, and Tab off the
  // last control must escape the sheet rather than wrap back into it. Both
  // regress if the sheet is ever rewrapped in a focus-trapping Dialog.
  test('does not steal focus into the sheet on mount', () => {
    renderSheet('peek');

    expect(document.activeElement).toBe(document.body);
  });

  test('does not trap Tab: a Tab keydown on the last control is not intercepted', () => {
    renderSheet('full');
    const sheet = screen.getByTestId('chart-sheet');
    const tabbables = sheet.querySelectorAll<HTMLElement>('button, a[href]');
    const last = tabbables[tabbables.length - 1];

    // fireEvent returns false when a handler called preventDefault on the
    // cancelable event; a trapping FocusScope would cancel the wrap here.
    const notPrevented = fireEvent.keyDown(last, { key: 'Tab' });

    expect(notPrevented).toBe(true);
  });

  test('collapses to closed on Escape', () => {
    const { onSnapChange } = renderSheet('full');

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onSnapChange).toHaveBeenCalledWith('closed');
  });

  test('ignores Escape when already collapsed off-screen', () => {
    const { onSnapChange } = renderSheet('hidden');

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onSnapChange).not.toHaveBeenCalled();
  });

  test('leaves Escape to a focused form control instead of collapsing', () => {
    const { onSnapChange } = renderSheet('full');
    const input = document.createElement('input');
    document.body.appendChild(input);

    fireEvent.keyDown(input, { key: 'Escape' });

    expect(onSnapChange).not.toHaveBeenCalled();
    input.remove();
  });

  test('Escape from a control inside the sheet hands focus to the grip, which stays reachable', () => {
    renderSheet('full');
    const row = playButtonFor(COUNTRY_KR.tracks[0]);
    row.focus();

    fireEvent.keyDown(row, { key: 'Escape' });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: /collapse chart/i }));
  });

  test('Escape leaves focus outside the sheet where it is', () => {
    renderSheet('full');

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(document.activeElement).toBe(document.body);
  });

  describe('reachability at each snap', () => {
    const WITH_RAIL: Country = {
      ...COUNTRY_KR,
      playlists: [
        {
          id: 'pl.a',
          name: 'First playlist',
        },
      ],
    };

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function reachableControls() {
      const sheet = screen.getByTestId('chart-sheet');
      return [...sheet.querySelectorAll<HTMLElement>('button, a[href], [tabindex]')].filter(
        (el) => el.getAttribute('tabindex') !== '-1' && el.closest('[inert]') === null,
      );
    }

    function stubViewport(onScreen: (block: Element) => boolean) {
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(private readonly cb: IntersectionObserverCallback) {}
          observe(block: Element) {
            this.cb(
              [
                {
                  target: block,
                  isIntersecting: onScreen(block),
                } as IntersectionObserverEntry,
              ],
              this as unknown as IntersectionObserver,
            );
          }
          disconnect() {}
          unobserve() {}
          takeRecords() {
            return [];
          }
        },
      );
    }

    const isRail = (block: Element) => block.querySelector("[role='tablist']") !== null;

    function modeButtons() {
      return within(screen.getByRole('group', { name: /chart mode/i })).getAllByRole('button');
    }

    test('at closed, blocks measured below the screen leave the tab order while the grip stays', () => {
      stubViewport(() => false);

      renderSheet('closed', { country: WITH_RAIL });

      const reachable = reachableControls();
      expect(reachable).toEqual([screen.getByRole('button', { name: /expand chart/i })]);
    });

    test('at closed, an on-screen rail stays reachable while the list stays out of reach', () => {
      stubViewport(() => true);

      renderSheet('closed', { country: WITH_RAIL });

      const reachable = reachableControls();
      expect(reachable).toContain(screen.getAllByRole('tab')[0]);
      expect(reachable).toContain(modeButtons()[0]);
      expect(reachable).not.toContain(screen.getByRole('tabpanel'));
      expect(reachable).not.toContain(playButtonFor(COUNTRY_KR.tracks[0]));
    });

    test("at closed, each block's reachability follows its own measurement", () => {
      stubViewport(isRail);

      renderSheet('closed', { country: WITH_RAIL });

      const reachable = reachableControls();
      expect(reachable).toContain(screen.getAllByRole('tab')[0]);
      expect(reachable).not.toContain(modeButtons()[0]);
      expect(reachable).not.toContain(screen.getByRole('tabpanel'));
    });

    test('at closed with nothing measured, the grip and rail stay reachable and the list does not', () => {
      renderSheet('closed', { country: WITH_RAIL });

      const reachable = reachableControls();
      expect(reachable).toContain(screen.getByRole('button', { name: /expand chart/i }));
      expect(reachable).toContain(screen.getAllByRole('tab')[0]);
      expect(reachable.filter((el) => el.closest("[role='tabpanel']"))).toEqual([]);
    });

    test('at hidden, nothing in the sheet is reachable even where measured on screen', () => {
      stubViewport(() => true);

      renderSheet('hidden', { country: WITH_RAIL });

      expect(reachableControls()).toEqual([]);
    });

    test.each<SnapState>(['peek', 'full'])(
      'at %s, the rail, mode tabs and list stay reachable even where measured off screen',
      (snap) => {
        stubViewport(() => false);

        renderSheet(snap, { country: WITH_RAIL });

        const reachable = reachableControls();
        expect(reachable).toContain(screen.getByRole('tabpanel'));
        expect(reachable).toContain(screen.getAllByRole('tab')[0]);
        expect(reachable).toContain(modeButtons()[0]);
      },
    );
  });

  test("renders the country's gem, matching what selectGem picks", () => {
    const selection = selectGem(COUNTRY_KR.tracks);
    if (!selection) throw new Error('fixture has tracks; expected a gem');

    renderSheet('peek');

    const region = screen.getByRole('region', { name: /local gem/i });
    expect(region.textContent).toContain(selection.gem.name);
    expect(region.textContent).toContain(selection.tier);
  });

  test('one-tap play from the gem card plays it on the audio store', () => {
    const selection = selectGem(COUNTRY_KR.tracks);
    if (!selection) throw new Error('fixture has tracks; expected a gem');
    const gem = selection.gem;
    const { store } = renderSheet('peek');

    // Scoped to the region: the gem also renders as an ordinary row further
    // down the list, which has its own same-named play button.
    const region = screen.getByRole('region', { name: /local gem/i });
    fireEvent.click(within(region).getByRole('button', { name: /play/i }));

    expect(store.getState().currentTrack).toEqual(gem);
    expect(store.getState().isPlaying).toBe(true);
  });

  test("renders no gem card, and doesn't throw, for a country with no tracks", () => {
    const emptyCountry: Country = { ...COUNTRY_KR, tracks: [] };
    const store = createAudioStore(() => makeMockAudio());

    expect(() =>
      render(
        <AudioStoreContext.Provider value={store}>
          <ChartSheet
            country={emptyCountry}
            chart={staticChart(emptyCountry)}
            countryCode="kr"
            mode="most_played"
            onModeChange={() => {}}
            snap="peek"
            onSnapChange={vi.fn()}
          />
        </AudioStoreContext.Provider>,
      ),
    ).not.toThrow();

    expect(screen.queryByRole('region', { name: /local gem/i })).toBeNull();
  });

  test("exposes data-snap='peek' when snap prop is peek", () => {
    renderSheet('peek');

    const sheet = screen.getByTestId('chart-sheet');
    expect(sheet.getAttribute('data-snap')).toBe('peek');
  });

  test("exposes data-snap='full' when snap prop is full", () => {
    renderSheet('full');

    const sheet = screen.getByTestId('chart-sheet');
    expect(sheet.getAttribute('data-snap')).toBe('full');
  });

  test("exposes data-snap='closed' when snap prop is closed", () => {
    renderSheet('closed');

    const sheet = screen.getByTestId('chart-sheet');
    expect(sheet.getAttribute('data-snap')).toBe('closed');
  });

  test("exposes data-snap='hidden' when snap prop is hidden", () => {
    renderSheet('hidden');

    const sheet = screen.getByTestId('chart-sheet');
    expect(sheet.getAttribute('data-snap')).toBe('hidden');
  });

  test("fires onSnapChange with 'full' when handle clicked while peek", () => {
    const { onSnapChange } = renderSheet('peek');

    fireEvent.click(screen.getByRole('button', { name: /expand chart/i }));

    expect(onSnapChange).toHaveBeenCalledWith('full');
  });

  test("fires onSnapChange with 'peek' when handle clicked while full", () => {
    const { onSnapChange } = renderSheet('full');

    fireEvent.click(screen.getByRole('button', { name: /collapse chart/i }));

    expect(onSnapChange).toHaveBeenCalledWith('peek');
  });

  test('snow follows an upward snap but ignores a resize or a return to the same snap', () => {
    const { setSnap, onSnapChange } = renderSheet('closed');
    const sheet = screen.getByTestId('chart-sheet');
    expect(sheet.dataset.snowLiftTo).toBeUndefined();
    setSnap('peek');
    expect(Number(sheet.dataset.snowLiftTo)).toBeCloseTo(
      (window.innerHeight * SNAP_Y_PCT.peek) / 100,
    );
    fireEvent.resize(window);
    expect(sheet.dataset.snowLiftTo).toBeUndefined();

    fireEvent.pointerDown(sheet, { clientY: 500, pointerType: 'mouse' });
    fireEvent.pointerMove(window, { clientY: 506 });
    expect(sheet.dataset.snowLiftTo).toBe('0');
    fireEvent.pointerMove(window, { clientY: 508 });
    fireEvent.pointerMove(window, { clientY: 508 });
    fireEvent.pointerUp(window);
    expect(onSnapChange).not.toHaveBeenCalled();
    expect(sheet.dataset.snowLiftTo).toBeUndefined();
    setSnap('full');
    expect(sheet.dataset.snowLiftTo).toBe('0');
    setSnap('peek');
    expect(sheet.dataset.snowLiftTo).toBeUndefined();
  });

  test('a snap change slides the sheet and the badge recede together', () => {
    const { setSnap } = renderSheet('peek');

    setSnap('full');

    expect(screen.getByTestId('chart-sheet').style.transition).toContain('transform');
    expect(document.documentElement.style.transition).toContain('--sheet-cover');
  });

  test.each<SnapState>(['peek', 'closed', 'hidden'])(
    'at %s, the globe lifts to centre in the area above the sheet',
    (snap) => {
      renderSheet(snap);

      const sheetTop = (SNAP_Y_PCT[snap] / 100) * window.innerHeight;
      expect(document.documentElement.style.getPropertyValue('--globe-lift')).toBe(
        `${(window.innerHeight - sheetTop) / 2}px`,
      );
    },
  );

  test('a drag past the top lifts the globe no further than the sheet at full does', () => {
    renderSheet('full');
    const grip = screen.getByRole('button', { name: /collapse chart/i });

    fireEvent.pointerDown(grip, { clientY: 300, pointerType: 'mouse' });
    fireEvent.pointerMove(window, { clientY: 294 });
    fireEvent.pointerMove(window, { clientY: 100 });

    expect(document.documentElement.style.getPropertyValue('--globe-lift')).toBe(
      `${window.innerHeight / 2}px`,
    );
    fireEvent.pointerUp(window);
  });

  test('the globe drops back to the middle of the screen when the sheet unmounts', () => {
    const { unmount } = renderSheet('peek');

    unmount();

    expect(document.documentElement.style.getPropertyValue('--globe-lift')).toBe('0px');
  });

  test('a snap change slides the globe with the sheet', () => {
    const { setSnap } = renderSheet('peek');

    setSnap('closed');

    expect(document.documentElement.style.transition).toContain('--globe-lift');
  });

  test('under reduced motion a snap change moves the sheet and badge without travel', () => {
    const matchMedia = preferReducedMotion();
    try {
      const { setSnap } = renderSheet('peek');

      setSnap('full');

      expect(screen.getByTestId('chart-sheet').style.transition).toBe('none');
      expect(document.documentElement.style.transition).toBe('none');
    } finally {
      matchMedia.mockRestore();
    }
  });

  test.each<[SnapState, string]>([
    ['full', 'true'],
    ['peek', 'false'],
    ['closed', 'false'],
  ])('at %s, the grip reports aria-expanded=%s', (snap, expanded) => {
    renderSheet(snap);

    const grip = screen.getByRole('button', {
      name: /(expand|collapse) chart/i,
    });
    expect(grip.getAttribute('aria-expanded')).toBe(expanded);
  });

  test('a drag that starts on the grip does not also toggle the sheet', () => {
    const { onSnapChange } = renderSheet('peek');
    const grip = screen.getByRole('button', { name: /expand chart/i });

    dragBody(grip, 500, 850);
    fireEvent.click(grip);

    expect(onSnapChange.mock.calls).toEqual([['closed']]);
  });

  test('a grip click after a drag has settled still toggles', async () => {
    const { onSnapChange } = renderSheet('peek');
    const grip = screen.getByRole('button', { name: /expand chart/i });
    dragBody(grip, 500, 850);
    await new Promise((r) => setTimeout(r, 0));

    fireEvent.click(grip);

    expect(onSnapChange).toHaveBeenLastCalledWith('full');
  });

  test('scrolls currentTrack into view when sheet transitions from closed', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    const rank = COUNTRY_KR.tracks[2].rank;
    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="closed"
          onSnapChange={vi.fn()}
          currentTrackRank={rank}
        />
      </AudioStoreProvider>,
    );

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={rank}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  test('reveals the playing row when a mode switch re-ranks it off screen', () => {
    vi.useFakeTimers();
    try {
      const scrollIntoViewMock = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoViewMock;
      const { rerender } = render(playingAtPeek('only_here'));
      scrollIntoViewMock.mockClear();
      // The row is pushed below the viewport, as the re-rank does; jsdom has no
      // layout, so the clip must be stubbed or the row reads as visible.
      stubRects(rect(0, 100), rect(200, 240));

      rerender(playingAtPeek('most_played'));
      // The reveal waits for the collapse/expand to settle before it measures,
      // so the scroll lands on final positions rather than a layout in motion.
      act(() => {
        vi.advanceTimersByTime(ROW_COLLAPSE_MS);
      });

      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('leaves an already-visible playing row where it is on a mode switch', () => {
    vi.useFakeTimers();
    try {
      const scrollIntoViewMock = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoViewMock;
      const { rerender } = render(playingAtPeek('only_here'));
      scrollIntoViewMock.mockClear();
      stubRects(rect(0, 300), rect(40, 80));

      rerender(playingAtPeek('most_played'));
      act(() => {
        vi.advanceTimersByTime(ROW_COLLAPSE_MS);
      });

      expect(scrollIntoViewMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('nudges a clipped row into view when it is tapped at peek', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    renderAtPeek(SPREAD_COUNTRY, 3);
    scrollIntoViewMock.mockClear();
    stubRects(rect(0, 100), rect(200, 240));

    fireEvent.click(playButtonFor(SPREAD_COUNTRY.tracks[2]));
    await frames(1);

    expect(scrollIntoViewMock).toHaveBeenCalledWith({
      block: 'nearest',
      behavior: 'smooth',
    });
  });

  test('under reduced motion a tapped clipped row jumps into view without travel', async () => {
    const matchMedia = preferReducedMotion();
    try {
      const scrollIntoViewMock = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoViewMock;
      renderAtPeek(SPREAD_COUNTRY, 3);
      scrollIntoViewMock.mockClear();
      stubRects(rect(0, 100), rect(200, 240));

      fireEvent.click(playButtonFor(SPREAD_COUNTRY.tracks[2]));
      await frames(1);

      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        block: 'nearest',
        behavior: 'instant',
      });
    } finally {
      matchMedia.mockRestore();
    }
  });

  test('leaves a fully-visible tapped row where it is', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    renderAtPeek(SPREAD_COUNTRY, 3);
    scrollIntoViewMock.mockClear();
    stubRects(rect(0, 300), rect(40, 80));

    fireEvent.click(playButtonFor(SPREAD_COUNTRY.tracks[2]));
    await frames(1);

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  test('a gem play does not scroll the list to its ranked-row duplicate', async () => {
    const selection = selectGem(COUNTRY_KR.tracks);
    if (!selection) throw new Error('fixture has tracks; expected a gem');
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    renderAtPeek(COUNTRY_KR, selection.gem.rank);
    scrollIntoViewMock.mockClear();
    // The gem's ranked duplicate is below the fold, so a reveal would yank to it.
    stubRects(rect(0, 100), rect(200, 240));

    const region = screen.getByRole('region', { name: /local gem/i });
    fireEvent.click(within(region).getByRole('button', { name: /play/i }));
    await frames(1);

    // The gem card carries no onPlay, so its tap raises no reveal signal.
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  test('does not scroll when transitioning between peek and full', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    const rank = COUNTRY_KR.tracks[0].rank;

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={rank}
        />
      </AudioStoreProvider>,
    );

    scrollIntoViewMock.mockClear();

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="full"
          onSnapChange={vi.fn()}
          currentTrackRank={rank}
        />
      </AudioStoreProvider>,
    );

    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  test('scrolls currentTrack into view when sheet transitions from hidden', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    const rank = COUNTRY_KR.tracks[2].rank;
    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="hidden"
          onSnapChange={vi.fn()}
          currentTrackRank={rank}
        />
      </AudioStoreProvider>,
    );

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={rank}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  test('scrolls currentTrack into view when scrollSignal increments while open', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    const rank = COUNTRY_KR.tracks[0].rank;

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={rank}
          scrollSignal={0}
        />
      </AudioStoreProvider>,
    );
    scrollIntoViewMock.mockClear();

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={rank}
          scrollSignal={1}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  test('does not scroll on a direct tap: a rank change with no step', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    // Off-screen row: a skip would pull it in, but a direct tap must not.
    stubRects(rect(0, 100), rect(200, 240));
    const first = COUNTRY_KR.tracks[0].rank;
    const other = COUNTRY_KR.tracks[2].rank;

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={first}
          stepSignal={0}
        />
      </AudioStoreProvider>,
    );
    scrollIntoViewMock.mockClear();

    // A tap: the rank changes but the step signal does not.
    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={other}
          stepSignal={0}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  test('does not scroll when currentTrackRank is null', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="closed"
          onSnapChange={vi.fn()}
          currentTrackRank={null}
        />
      </AudioStoreProvider>,
    );

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={null}
        />
      </AudioStoreProvider>,
    );

    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  test('scrolls the now-playing row into view on a skip while open when the row is off-screen', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    // Row sits below the peek viewport, so reveal-only must pull it in.
    stubRects(rect(0, 100), rect(200, 240));
    const first = COUNTRY_KR.tracks[0].rank;
    const next = COUNTRY_KR.tracks[2].rank;

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={first}
          stepSignal={0}
        />
      </AudioStoreProvider>,
    );
    scrollIntoViewMock.mockClear();

    // A skip: the rank changes and the step signal bumps.
    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={next}
          stepSignal={1}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  test('does not scroll when the playing country differs from the displayed country', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    // Row would be off-screen, but the now-playing track belongs to another
    // country, so its rank must not scroll the browsed country's list.
    stubRects(rect(0, 100), rect(200, 240));
    const first = COUNTRY_KR.tracks[0].rank;
    const next = COUNTRY_KR.tracks[2].rank;

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={first}
          currentCountryCode="us"
          currentChartRef={SONGS_CHART}
        />
      </AudioStoreProvider>,
    );
    scrollIntoViewMock.mockClear();

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={next}
          currentCountryCode="us"
          currentChartRef={SONGS_CHART}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  test('a reopen asked from another country scrolls on the first ask, once the displayed country catches up', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    // A rank the browsed country also has, so a scroll during the mismatch would
    // land on its unrelated row.
    const rank = COUNTRY_KR.tracks[2].rank;
    const props = {
      snap: 'peek' as const,
      onSnapChange: vi.fn(),
      currentTrackRank: rank,
      currentCountryCode: 'kr',
      currentChartRef: SONGS_CHART,
    };

    // Browsing one country while another's track plays. The reopen bumps the
    // signal a render before the route swaps the displayed country over.
    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          {...props}
          country={COUNTRY_US}
          chart={staticChart(COUNTRY_US)}
          countryCode="us"
          mode="most_played"
          onModeChange={() => {}}
          scrollSignal={0}
        />
      </AudioStoreProvider>,
    );
    scrollIntoViewMock.mockClear();

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          {...props}
          country={COUNTRY_US}
          chart={staticChart(COUNTRY_US)}
          countryCode="us"
          mode="most_played"
          onModeChange={() => {}}
          scrollSignal={1}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          {...props}
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          scrollSignal={1}
        />
      </AudioStoreProvider>,
    );
    // The swapped list takes the extra frame it waits for its layout on.
    await frames(2);

    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  test('a step that lands in another country reveals its row once the displayed country catches up', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    // A roll lands deep in the new chart while its list remounts at the top, so
    // the row needs revealing rather than already sitting in view.
    stubRects(rect(0, 100), rect(200, 240));
    const landed = COUNTRY_KR.tracks[2].rank;
    const base = { snap: 'peek' as const, onSnapChange: vi.fn() };

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          {...base}
          country={COUNTRY_US}
          chart={staticChart(COUNTRY_US)}
          countryCode="us"
          mode="most_played"
          onModeChange={() => {}}
          currentTrackRank={COUNTRY_US.tracks[0].rank}
          currentCountryCode="us"
          currentChartRef={SONGS_CHART}
          stepSignal={0}
        />
      </AudioStoreProvider>,
    );
    scrollIntoViewMock.mockClear();

    // The roll steps into another country's track a render before the route
    // swaps the displayed chart over.
    rerender(
      <AudioStoreProvider>
        <ChartSheet
          {...base}
          country={COUNTRY_US}
          chart={staticChart(COUNTRY_US)}
          countryCode="us"
          mode="most_played"
          onModeChange={() => {}}
          currentTrackRank={landed}
          currentCountryCode="kr"
          currentChartRef={SONGS_CHART}
          stepSignal={1}
        />
      </AudioStoreProvider>,
    );
    await frames(2);

    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          {...base}
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          currentTrackRank={landed}
          currentCountryCode="kr"
          currentChartRef={SONGS_CHART}
          stepSignal={1}
        />
      </AudioStoreProvider>,
    );
    await frames(2);

    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  test('drops a held reopen ask once nothing is playing, rather than firing it at the next track', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    // The row the user goes on to tap is off-screen, so only a stale reopen
    // surviving the silence could pull the list to it: a direct tap carries no
    // step, and so must never scroll on its own.
    stubRects(rect(0, 100), rect(200, 240));
    const rank = COUNTRY_KR.tracks[2].rank;
    const base = { snap: 'peek' as const, onSnapChange: vi.fn() };

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          {...base}
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          currentTrackRank={COUNTRY_KR.tracks[0].rank}
          currentCountryCode="us"
          currentChartRef={SONGS_CHART}
          scrollSignal={0}
        />
      </AudioStoreProvider>,
    );
    scrollIntoViewMock.mockClear();

    // An ask raised while another country's track plays, so it goes unanswered.
    rerender(
      <AudioStoreProvider>
        <ChartSheet
          {...base}
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          currentTrackRank={COUNTRY_KR.tracks[0].rank}
          currentCountryCode="us"
          currentChartRef={SONGS_CHART}
          scrollSignal={1}
        />
      </AudioStoreProvider>,
    );

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          {...base}
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          currentTrackRank={null}
          currentCountryCode={null}
          currentChartRef={null}
          scrollSignal={1}
        />
      </AudioStoreProvider>,
    );

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          {...base}
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          currentTrackRank={rank}
          currentCountryCode="kr"
          currentChartRef={SONGS_CHART}
          scrollSignal={1}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  test('does not scroll when the track changes while open but the row is already fully visible', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;
    stubRects(rect(0, 100), rect(10, 50));
    const first = COUNTRY_KR.tracks[0].rank;
    const next = COUNTRY_KR.tracks[2].rank;

    const { rerender } = render(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={first}
        />
      </AudioStoreProvider>,
    );
    scrollIntoViewMock.mockClear();

    rerender(
      <AudioStoreProvider>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="peek"
          onSnapChange={vi.fn()}
          currentTrackRank={next}
        />
      </AudioStoreProvider>,
    );
    await new Promise<void>((r) => requestAnimationFrame(() => r()));

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  test('expands to full when the body is dragged up from peek', () => {
    const { onSnapChange } = renderSheet('peek');

    dragBody(screen.getByTestId('chart-sheet'), 500, 150);

    expect(onSnapChange).toHaveBeenCalledWith('full');
  });

  test('collapses toward closed when the body is dragged down from peek', () => {
    const { onSnapChange } = renderSheet('peek');

    dragBody(screen.getByTestId('chart-sheet'), 500, 850);

    expect(onSnapChange).toHaveBeenCalledWith('closed');
  });

  test('yields to list scroll on pointer down when the list is scrolled', () => {
    const { onSnapChange } = renderSheet('peek');
    const list = screen.getByRole('list');
    setScrollTop(list, 40);

    fireEvent.pointerDown(list, { clientY: 500, pointerType: 'mouse' });

    expect(onSnapChange).not.toHaveBeenCalled();
  });

  test('does not change snap on a tap below the drag threshold', () => {
    const { onSnapChange } = renderSheet('peek');

    fireEvent.pointerDown(screen.getByTestId('chart-sheet'), {
      clientY: 500,
      pointerType: 'mouse',
    });
    fireEvent.pointerUp(window);

    expect(onSnapChange).not.toHaveBeenCalled();
  });

  test('hands off to a collapse when the full list is dragged down from the top', () => {
    const { onSnapChange } = renderSheet('full');
    const list = screen.getByRole('list');
    setScrollTop(list, 0);

    dispatchTouch(list, 'touchstart', 300);
    dispatchTouch(list, 'touchmove', 340);
    dispatchTouch(list, 'touchmove', 700);
    dispatchTouch(list, 'touchend', 700);

    expect(onSnapChange).toHaveBeenCalledWith('peek');
  });

  test('does not hand off while the full list is still scrolled', () => {
    const { onSnapChange } = renderSheet('full');
    const list = screen.getByRole('list');
    setScrollTop(list, 80);

    dispatchTouch(list, 'touchstart', 300);
    dispatchTouch(list, 'touchmove', 340);
    dispatchTouch(list, 'touchend', 340);

    expect(onSnapChange).not.toHaveBeenCalled();
  });
});

describe('ChartSheet commentary focus', () => {
  // The focus-mode teasers carry data-commentary-teaser; the gem card's accordion
  // does not, so this selects a ranked row's commentary teaser.
  function firstTeaser(container: HTMLElement) {
    return container.querySelector<HTMLButtonElement>('[data-commentary-teaser]');
  }

  test('opening a teaser focuses its card and dims the other rows', () => {
    const { container } = renderSheet('full');
    const teaser = firstTeaser(container);
    expect(teaser).not.toBeNull();

    fireEvent.click(teaser!);

    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();
    expect(container.querySelector("li[class*='pointer-events-none']")).not.toBeNull();
  });

  test('a press that opens a card counts as a commentary read', () => {
    const { container } = renderSheet('full');
    trackEvent.mockClear();

    fireEvent.click(firstTeaser(container)!);

    expect(trackEvent).toHaveBeenCalledWith('commentary_opened', expect.anything());
  });

  test('a find-in-page match that opens a card does not count as a read', () => {
    const { container } = renderSheet('full');
    const panel = firstTeaser(container)!.parentElement!.querySelector('[hidden]')!;
    trackEvent.mockClear();

    act(() => {
      panel.dispatchEvent(new Event('beforematch'));
    });

    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();
    expect(trackEvent).not.toHaveBeenCalledWith('commentary_opened', expect.anything());
  });

  test('a find-in-page open leaves the other rows live, so the next search can reach them', () => {
    const { container } = renderSheet('full');
    const panel = firstTeaser(container)!.parentElement!.querySelector('[hidden]')!;

    act(() => {
      panel.dispatchEvent(new Event('beforematch'));
    });

    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();
    expect(container.querySelector('li[inert]')).toBeNull();
  });

  test('the commentary badge toggles: a repeat focus ask for the open row closes it', () => {
    const store = createAudioStore(() => makeMockAudio());
    const track = COUNTRY_KR.tracks[0];
    const view = (nonce: number) => (
      <AudioStoreContext.Provider value={store}>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode="most_played"
          onModeChange={() => {}}
          snap="full"
          onSnapChange={vi.fn()}
          focusIntent={{ track, nonce }}
        />
      </AudioStoreContext.Provider>
    );

    const { container, rerender } = render(view(1));
    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();

    // The same badge pressed again: a fresh nonce for the open row closes it.
    rerender(view(2));
    expect(container.querySelector('[data-commentary-card]')).toBeNull();

    rerender(view(3));
    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();
  });

  test('a mode switch closes an open commentary card', () => {
    const store = createAudioStore(() => makeMockAudio());
    const view = (mode: 'most_played' | 'only_here') => (
      <AudioStoreContext.Provider value={store}>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode="kr"
          mode={mode}
          onModeChange={vi.fn()}
          snap="full"
          onSnapChange={vi.fn()}
        />
      </AudioStoreContext.Provider>
    );
    const { container, rerender } = render(view('most_played'));
    fireEvent.click(firstTeaser(container)!);
    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();

    // The card is taller than a collapsing row can hold, and its row may be one
    // the switch drops, so the switch closes it rather than clip it.
    rerender(view('only_here'));

    expect(container.querySelector('[data-commentary-card]')).toBeNull();
  });

  test('dimmed siblings and the gem card recede and go inert', () => {
    const { container } = renderSheet('full');
    fireEvent.click(firstTeaser(container)!);

    const sibling = container.querySelector('li[data-rank]:not([data-commentary-card])');
    expect(sibling?.hasAttribute('inert')).toBe(true);

    // The gem card is the one ranked-list <li> without a data-rank; its recede
    // sits on the inner wrapper, the <li> itself carrying the fold-collapse.
    const gemLi = container.querySelector('ol > li:not([data-rank])');
    expect(gemLi?.hasAttribute('inert')).toBe(true);
    expect(gemLi?.querySelector('div')?.className).toContain('opacity-40');
  });

  test('Escape closes the focused card without collapsing the sheet', () => {
    const { container, onSnapChange } = renderSheet('full');
    fireEvent.click(firstTeaser(container)!);
    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(container.querySelector('[data-commentary-card]')).toBeNull();
    // The card owns the first Escape; the sheet-collapse handler stands down.
    expect(onSnapChange).not.toHaveBeenCalled();
  });

  test('a second Escape, after the card closes, collapses the sheet', () => {
    const { container, onSnapChange } = renderSheet('full');
    fireEvent.click(firstTeaser(container)!);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onSnapChange).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onSnapChange).toHaveBeenCalledWith('closed');
  });

  test('a click on the sheet outside the card (a dimmed sibling) closes it', () => {
    const { container } = renderSheet('full');
    fireEvent.click(firstTeaser(container)!);
    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();

    const sibling = container.querySelector('li[data-rank]:not([data-commentary-card])');
    fireEvent.click(sibling!);

    expect(container.querySelector('[data-commentary-card]')).toBeNull();
  });

  test('a click outside the sheet (persistent chrome) keeps the card open', () => {
    const { container } = renderSheet('full');
    fireEvent.click(firstTeaser(container)!);
    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();

    // The mini-player and other chrome live outside the sheet element; clicking
    // them must not collapse the card.
    fireEvent.click(document.body);

    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();
  });

  test('switching country closes the card and does not restore it on return', () => {
    const store = createAudioStore(() => makeMockAudio());
    const view = (cc: string) => (
      <AudioStoreContext.Provider value={store}>
        <ChartSheet
          country={COUNTRY_KR}
          chart={staticChart(COUNTRY_KR)}
          countryCode={cc}
          mode="most_played"
          onModeChange={() => {}}
          snap="full"
          onSnapChange={vi.fn()}
        />
      </AudioStoreContext.Provider>
    );
    const { container, rerender } = render(view('kr'));
    fireEvent.click(firstTeaser(container)!);
    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();

    rerender(view('us'));
    rerender(view('kr'));

    expect(container.querySelector('[data-commentary-card]')).toBeNull();
  });

  test('with the volume popover open over a card, one Escape on its mute button closes only the popover', async () => {
    const { container, onSnapChange } = renderSheet('full', {
      alongside: <VolumeControl />,
    });
    fireEvent.click(firstTeaser(container)!);
    fireEvent.click(screen.getByRole('button', { name: 'Volume' }));
    const mute = screen.getByRole('button', { name: 'Mute' });
    mute.focus();

    fireEvent.keyDown(mute, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());
    expect(container.querySelector('[data-commentary-card]')).not.toBeNull();
    expect(onSnapChange).not.toHaveBeenCalled();
  });
});

describe('ChartSheet under the country list', () => {
  test('with the country list open over the sheet, one Escape closes only the list', async () => {
    const { onSnapChange } = renderSheet('peek', {
      alongside: <CountrySelector />,
    });
    fireEvent.click(screen.getByRole('button', { name: /choose a country/i }));

    fireEvent.keyDown(document.body, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Countries' })).toBeNull());
    expect(onSnapChange).not.toHaveBeenCalled();
  });
});
