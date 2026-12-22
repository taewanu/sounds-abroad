import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { globeChartStore, type SettleVia } from '@/lib/globe-chart-store';
import { tourBridge } from '@/lib/tour-bridge';

import type { TourRecord } from './teaching-record';
import { TourHost, type TourHostProps } from './tour-host';
import { markLearned, readRecord, writeRecord } from './tour-record-store';
import { TEACH_ORDER } from './tour-step';

function stubMatchMedia(reduced: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('reduce') ? reduced : false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

function seedRecord(record: TourRecord) {
  writeRecord(record);
}

function renderHost(overrides: Partial<TourHostProps> = {}) {
  const props: TourHostProps = {
    snap: 'peek',
    currentTrackKey: null,
    ...overrides,
  };
  const utils = render(<TourHost {...props} />);
  const rerenderWith = (next: Partial<TourHostProps>) =>
    utils.rerender(<TourHost {...props} {...next} />);
  return { ...utils, rerenderWith };
}

function makeGlobeReady() {
  act(() => {
    tourBridge.getState().setGlobeStatus('ready');
  });
}

function settle(via: SettleVia, changed: boolean) {
  act(() => {
    globeChartStore.getState().signalSettle(via, changed);
  });
}

function setListOpen(open: boolean) {
  act(() => {
    tourBridge.getState().setCountryListOpen(open);
  });
}

// Performs the drag and list beats, leaving the tour on the sheet beat.
function passGlobeBeats() {
  settle('drag', true);
  setListOpen(true);
  setListOpen(false);
}

const beatOf = (getByTestId: (id: string) => HTMLElement) =>
  getByTestId('tour-overlay').getAttribute('data-beat');

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  globeChartStore.setState({ readMode: false, lastSettle: { via: 'external', changed: false } });
  act(() => {
    tourBridge.setState({ globeStatus: 'loading', tourDone: false, countryListOpen: false });
  });
});

describe('TourHost', () => {
  test('stays hidden for a user who dismissed the tour, even once the globe is ready', () => {
    stubMatchMedia(false);
    seedRecord({ learned: [], shows: 1, dismissed: true });

    const { queryByTestId } = renderHost();
    makeGlobeReady();

    expect(queryByTestId('tour-overlay')).toBeNull();
  });

  test('stays hidden once the appearance cap is reached', () => {
    stubMatchMedia(false);
    seedRecord({ learned: ['drag'], shows: 2, dismissed: false });

    const { queryByTestId } = renderHost();
    makeGlobeReady();

    expect(queryByTestId('tour-overlay')).toBeNull();
  });

  test('stays hidden until the globe is ready', () => {
    stubMatchMedia(false);

    const { queryByTestId } = renderHost();

    expect(queryByTestId('tour-overlay')).toBeNull();
  });

  test('opens on the drag beat with the demo hand and its badge', () => {
    stubMatchMedia(false);

    const { getByTestId } = renderHost();
    makeGlobeReady();

    expect(beatOf(getByTestId)).toBe('drag');
    expect(getByTestId('tour-flick-hint')).toBeTruthy();
    const badge = getByTestId('tour-badge');
    expect(badge.getAttribute('role')).toBe('status');
    expect(badge.textContent).toMatch(/drag a country to the middle/i);
  });

  test('re-teaches only the un-learned beats, opening on the first of them', () => {
    stubMatchMedia(false);
    seedRecord({ learned: ['drag', 'list'], shows: 1, dismissed: false });

    const { getByTestId } = renderHost();
    makeGlobeReady();

    expect(beatOf(getByTestId)).toBe('pull-sheet');
  });

  test('a drag landing on a new country advances to the list beat', () => {
    stubMatchMedia(false);
    const { getByTestId } = renderHost();
    makeGlobeReady();

    settle('drag', true);

    expect(beatOf(getByTestId)).toBe('list');
  });

  test.each<[string, SettleVia, boolean]>([
    ['a tap step', 'step', true],
    ['a list pick or followed link', 'external', true],
    ['a drag that settles back where it started', 'drag', false],
  ])('%s does not perform the drag beat', (_label, via, changed) => {
    stubMatchMedia(false);
    const { getByTestId } = renderHost();
    makeGlobeReady();

    settle(via, changed);

    expect(beatOf(getByTestId)).toBe('drag');
  });

  test('opening the country list performs the list beat, and the tour hides under the list', () => {
    stubMatchMedia(false);
    const { getByTestId, queryByTestId } = renderHost();
    makeGlobeReady();
    settle('drag', true);

    setListOpen(true);

    expect(queryByTestId('tour-overlay')).toBeNull();

    setListOpen(false);

    expect(beatOf(getByTestId)).toBe('pull-sheet');
  });

  test('the list beat steps aside while the sheet covers the country button', () => {
    stubMatchMedia(false);
    const { getByTestId, queryByTestId, rerenderWith } = renderHost();
    makeGlobeReady();
    settle('drag', true);

    act(() => {
      rerenderWith({ snap: 'full' });
    });

    expect(queryByTestId('tour-overlay')).toBeNull();

    act(() => {
      rerenderWith({ snap: 'peek' });
    });

    expect(beatOf(getByTestId)).toBe('list');
  });

  test('Escape belongs to the open country list, not the tour', () => {
    stubMatchMedia(false);
    renderHost();
    makeGlobeReady();
    setListOpen(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(readRecord().dismissed).toBe(false);
  });

  test('the X control ends the tour and latches dismissed permanently', () => {
    stubMatchMedia(false);
    const { getByRole, queryByTestId } = renderHost();
    makeGlobeReady();

    fireEvent.click(getByRole('button', { name: 'Dismiss tour' }));

    expect(queryByTestId('tour-overlay')).toBeNull();
    expect(readRecord().dismissed).toBe(true);
  });

  test('Escape dismisses the tour and latches dismissed permanently', () => {
    stubMatchMedia(false);
    const { queryByTestId } = renderHost();
    makeGlobeReady();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(queryByTestId('tour-overlay')).toBeNull();
    expect(readRecord().dismissed).toBe(true);
  });

  test('advances to the track beat when the sheet is pulled to full', () => {
    stubMatchMedia(false);
    const { getByTestId, rerenderWith } = renderHost();
    makeGlobeReady();
    passGlobeBeats();

    act(() => {
      rerenderWith({ snap: 'full' });
    });

    expect(beatOf(getByTestId)).toBe('tap-track');
  });

  test('completes and records every beat as learned when a track previews', () => {
    stubMatchMedia(false);
    const { queryByTestId, rerenderWith } = renderHost();
    makeGlobeReady();
    passGlobeBeats();

    act(() => {
      rerenderWith({ snap: 'full' });
    });
    act(() => {
      rerenderWith({ snap: 'full', currentTrackKey: 'track-1' });
    });

    expect(queryByTestId('tour-overlay')).toBeNull();
    expect(readRecord().learned).toEqual(TEACH_ORDER);
  });

  test('a track already previewing when the track beat opens does not skip it', () => {
    stubMatchMedia(false);
    // A track was played earlier, for instance by an accidental tap in an earlier beat.
    const { getByTestId, rerenderWith } = renderHost({ currentTrackKey: 'pre' });
    makeGlobeReady();
    passGlobeBeats();

    act(() => {
      rerenderWith({ snap: 'full', currentTrackKey: 'pre' });
    });

    // The track beat baselines the already-playing track, so it keeps teaching
    // rather than auto-completing on a preview from before the beat.
    expect(beatOf(getByTestId)).toBe('tap-track');
  });

  test('a lesson learned outside the tour survives the tour persisting its own progress', () => {
    stubMatchMedia(false);
    renderHost();
    makeGlobeReady();

    act(() => {
      markLearned('tap-track');
    });
    settle('drag', true);

    expect(readRecord().learned).toEqual(expect.arrayContaining(['drag', 'tap-track']));
    expect(readRecord().shows).toBe(1);
  });

  test('keeps the badge and its accessible text under reduced motion', () => {
    stubMatchMedia(true);
    const { getByTestId } = renderHost();
    makeGlobeReady();

    // The badge stays mounted as the wordless tour's a11y fallback. The breathe
    // and hand animations are suppressed by a CSS media query, which jsdom does
    // not evaluate, so that suppression is device-verified, not asserted here.
    const badge = getByTestId('tour-badge');
    expect(badge.getAttribute('aria-hidden')).toBeNull();
    expect(badge.textContent).toMatch(/drag a country to the middle/i);
  });

  test('withholds the track spotlight until the sheet finishes rising', () => {
    stubMatchMedia(false);
    const sheet = document.createElement('div');
    sheet.setAttribute('data-testid', 'chart-sheet');
    sheet.innerHTML = '<ol><li data-rank="1">track</li></ol>';
    document.body.appendChild(sheet);

    const { getByTestId, queryByTestId, rerenderWith } = renderHost();
    makeGlobeReady();
    passGlobeBeats();
    act(() => {
      rerenderWith({ snap: 'full' });
    });

    expect(beatOf(getByTestId)).toBe('tap-track');
    expect(queryByTestId('tour-tap-hint')).toBeNull();

    act(() => {
      const end = new Event('transitionend', { bubbles: true });
      Object.defineProperty(end, 'propertyName', { value: 'transform' });
      sheet.dispatchEvent(end);
    });

    expect(queryByTestId('tour-tap-hint')).toBeTruthy();

    document.body.removeChild(sheet);
  });

  test('hides the demo hand on a globe grab, then re-arms it on a no-op settle', () => {
    stubMatchMedia(false);
    const { getByTestId, queryByTestId } = renderHost();
    makeGlobeReady();

    expect(getByTestId('tour-flick-hint')).toBeTruthy();

    const globe = render(<canvas />).container.querySelector('canvas')!;
    act(() => {
      fireEvent.pointerDown(globe);
    });

    expect(queryByTestId('tour-flick-hint')).toBeNull();
    expect(beatOf(getByTestId)).toBe('drag');

    settle('drag', false);

    expect(queryByTestId('tour-flick-hint')).toBeTruthy();
  });

  test('a tap on the chart sheet does not hide the demo hand', () => {
    stubMatchMedia(false);
    const sheet = document.createElement('div');
    sheet.setAttribute('data-testid', 'chart-sheet');
    document.body.appendChild(sheet);

    const { getByTestId } = renderHost();
    makeGlobeReady();

    act(() => {
      fireEvent.pointerDown(sheet);
    });

    expect(getByTestId('tour-flick-hint')).toBeTruthy();

    document.body.removeChild(sheet);
  });

  test('a secondary press leaves the drag hint visible', () => {
    stubMatchMedia(false);
    const { getByTestId } = renderHost();
    makeGlobeReady();
    const globe = render(<canvas />).container.querySelector('canvas')!;
    fireEvent.pointerDown(globe, { pointerId: 1, button: 2 });
    expect(getByTestId('tour-flick-hint')).toBeTruthy();
  });

  test('a press on another control cannot block the globe click that restores the hand', () => {
    stubMatchMedia(false);
    const { queryByTestId } = renderHost();
    const { container } = render(
      <>
        <button>Shuffle</button>
        <canvas />
      </>,
    );
    makeGlobeReady();
    const control = container.querySelector('button')!;
    const globe = container.querySelector('canvas')!;

    fireEvent.pointerDown(control, { pointerId: 1, clientX: 100 });
    fireEvent.pointerDown(globe, { pointerId: 2 });
    expect(queryByTestId('tour-flick-hint')).toBeNull();
    fireEvent.pointerUp(globe, { pointerId: 2 });
    fireEvent.pointerUp(control, { pointerId: 1, clientX: 180 });
    expect(queryByTestId('tour-flick-hint')).toBeTruthy();
  });

  test('opening the chart during a drag restores the hand on release without a landing', () => {
    stubMatchMedia(false);
    const { queryByTestId } = renderHost();
    makeGlobeReady();
    const globe = render(<canvas />).container.querySelector('canvas')!;
    fireEvent.pointerDown(globe, { pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(globe, { pointerId: 1, clientX: 180 });
    expect(queryByTestId('tour-flick-hint')).toBeNull();
    globeChartStore.getState().setReadMode(true);
    fireEvent.pointerUp(globe, { pointerId: 1, clientX: 100 });
    expect(queryByTestId('tour-flick-hint')).toBeTruthy();
  });

  test('a click without a landing restores the hand while a released spin waits for its landing', () => {
    stubMatchMedia(false);
    const { queryByTestId } = renderHost();
    makeGlobeReady();

    const globe = render(<canvas />).container.querySelector('canvas')!;
    fireEvent.pointerDown(globe, { pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(globe, { pointerId: 2, clientX: 180 });
    fireEvent.pointerUp(globe, { pointerId: 2, clientX: 100 });
    expect(queryByTestId('tour-flick-hint')).toBeNull();
    fireEvent.pointerUp(globe, { pointerId: 1, clientX: 104 });
    expect(queryByTestId('tour-flick-hint')).toBeTruthy();

    fireEvent.pointerDown(globe, { pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(globe, { pointerId: 1, clientX: 180 });
    fireEvent.pointerUp(globe, { pointerId: 1, clientX: 100 });
    expect(queryByTestId('tour-flick-hint')).toBeNull();
  });
});

describe('TourHost gate for the contextual cues', () => {
  test('opens at once when no tour is owed this visit', () => {
    stubMatchMedia(false);
    seedRecord({ learned: [], shows: 2, dismissed: false });

    renderHost();

    expect(tourBridge.getState().tourDone).toBe(true);
  });

  test('stays shut while the tour waits for the globe and while it is on screen', () => {
    stubMatchMedia(false);

    renderHost();

    expect(tourBridge.getState().tourDone).toBe(false);

    makeGlobeReady();

    expect(tourBridge.getState().tourDone).toBe(false);
  });

  test("opens the moment this visit's run ends, though the tour is still owed on a later visit", () => {
    stubMatchMedia(false);
    const { getByRole } = renderHost();
    makeGlobeReady();
    settle('drag', true);

    fireEvent.click(getByRole('button', { name: 'Dismiss tour' }));

    expect(tourBridge.getState().tourDone).toBe(true);
  });

  test('removes the abandoned teaching keys on mount', () => {
    stubMatchMedia(false);
    localStorage.setItem('sounds-abroad:tour:v2', '{"learned":["gesture"]}');

    renderHost();

    expect(localStorage.getItem('sounds-abroad:tour:v2')).toBeNull();
  });
});
