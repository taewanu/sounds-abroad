import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
  type MockInstance,
} from 'vitest';

import { CountrySelector } from '@/components/country-selector';
import { readRecord } from '@/components/globe/edge-hint-record';
import { GlobeContextUnavailable } from '@/components/globe/globe-context';
import { GlobeMount } from '@/components/globe/globe-mount';
import {
  readRecord as readTourRecord,
  writeRecord as writeTourRecord,
} from '@/components/tour/tour-record-store';
import { CHARTS, CODE_BR, CODE_US, COUNTRY_BR, COUNTRY_US } from '@/lib/__fixtures__';
import { requestUrl } from '@/lib/__fixtures__/request-url';
import type { AudioEngine } from '@/lib/audio-engine';
import { SONGS_CHART } from '@/lib/chart-ref';
import { emptyCountry, type ChartFile, type Country, type Track } from '@/lib/chart-schema';
import { chartPath, countryPath } from '@/lib/chart-url';
import { COUNTRIES } from '@/lib/countries';
import { MAX_ROLL_ATTEMPTS } from '@/lib/end-of-chart-roll';
import { EXPANSION_COUNTRIES } from '@/lib/expansion-countries';
import { globeChartStore } from '@/lib/globe-chart-store';
import { selectGem } from '@/lib/select-gem';
import { tourBridge } from '@/lib/tour-bridge';

const mockSearchParams = vi.hoisted(() => ({
  value: new URLSearchParams(),
}));
const mockPathname = vi.hoisted(() => ({
  value: '/',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname.value,
  useSearchParams: () => mockSearchParams.value,
}));

// Every test starts from a bare home arrival; a test that wants a country in
// the URL sets the path (canonical) or a ?cc= query (legacy) itself.
beforeEach(() => {
  mockPathname.value = '/';
  mockSearchParams.value = new URLSearchParams();
  // Playback reaching the end of the eager rows reads deeper; by default every
  // chart ends where the payload does. A test that reads anything stubs its own.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 404 })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// The landing country is rolled client-side after mount; pin the roll so each
// test controls where the screen lands when no ?cc= is present.
const landingPick = vi.hoisted(() => ({ value: '' }));

vi.mock('@/lib/landing-code', () => ({
  pickLandingCountry: () => landingPick.value,
}));

// A controllable stand-in for the browser audio engine so a test can play and
// end a track on demand.
const audioEngine = vi.hoisted(() => {
  let listeners: Partial<Record<string, Array<() => void>>> = {};
  return {
    reset() {
      listeners = {};
    },
    create(): AudioEngine {
      let src = '';
      return {
        get src() {
          return src;
        },
        set src(value: string) {
          src = value;
        },
        volumeAdjustable: true,
        play: () => Promise.resolve(),
        pause: () => {},
        setVolume: () => {},
        setMuted: () => {},
        addEventListener: (type, listener) => {
          (listeners[type] ??= []).push(listener);
        },
        removeEventListener: () => {},
      };
    },
    end() {
      (listeners.ended ?? []).forEach((listener) => listener());
    },
  };
});

vi.mock('@/lib/audio-engine', () => ({
  createBrowserAudioEngine: () => audioEngine.create(),
}));

const { captureGlobeError, renderer } = vi.hoisted(() => ({
  captureGlobeError: vi.fn(),
  renderer: { error: null as Error | null },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: captureGlobeError }));
vi.mock('next/dynamic', () => ({
  default: () =>
    function MockGlobe() {
      if (renderer.error) throw renderer.error;
      return <canvas aria-label="Globe" />;
    },
}));

import { ChartScreen } from './chart-screen';

function captureMediaSessionHandlers() {
  const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler | null>> = {};
  Object.defineProperty(navigator, 'mediaSession', {
    configurable: true,
    value: {
      metadata: null,
      playbackState: 'none',
      setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        handlers[action] = handler;
      },
    },
  });
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, 'mediaSession');
  });
  return handlers;
}

test('a WebGL initialization failure leaves the linked chart, picker and playback usable', () => {
  const error = new GlobeContextUnavailable();
  renderer.error = error;
  const originalTour = tourBridge.getState();
  const originalRecord = readTourRecord();
  writeTourRecord({ learned: [], shows: 0, dismissed: false });
  onTestFinished(() => {
    renderer.error = null;
    captureGlobeError.mockClear();
    tourBridge.setState(originalTour);
    writeTourRecord(originalRecord);
  });
  mockPathname.value = countryPath(CODE_BR);
  render(
    <>
      <GlobeMount />
      <CountrySelector />
      <ChartScreen charts={CHARTS} />
    </>,
    { onCaughtError: () => {} },
  );

  expect(captureGlobeError).toHaveBeenCalledExactlyOnceWith(error, { level: 'warning' });
  expect(screen.queryByLabelText('Globe')).toBeNull();
  expect(screen.queryByRole('button', { name: /surprise me/i })).toBeNull();
  expect(screen.queryByTestId('tour-overlay')).toBeNull();
  expect(tourBridge.getState().tourDone).toBe(true);
  expect(readTourRecord().shows).toBe(0);
  expect(screen.getByRole('heading', { name: 'Brazil' })).toBeTruthy();

  const preview = screen.getAllByRole('button', { name: /^play preview of .+ by /i })[0];
  const label = preview.getAttribute('aria-label');
  fireEvent.click(preview);
  const pause = screen.getByRole('button', { name: label?.replace(/^Play/, 'Pause') });
  expect(pause).toBeTruthy();

  const pushState = vi.spyOn(window.history, 'pushState');
  onTestFinished(() => {
    pushState.mockRestore();
  });
  fireEvent.click(screen.getByRole('button', { name: /choose a country/i }));
  expect(pause.getAttribute('aria-label')).toBe(label?.replace(/^Play/, 'Pause'));
  fireEvent.click(screen.getByRole('button', { name: 'Americas' }));
  fireEvent.click(screen.getByRole('button', { name: 'United States' }));
  expect(screen.getByRole('button', { name: label?.replace(/^Play/, 'Pause') })).toBeTruthy();
  expect(pushState).toHaveBeenCalledExactlyOnceWith(null, '', countryPath(CODE_US));
  expect(globeChartStore.getState().selectedCountry).toBe(CODE_US);
});

test('unexpected renderer failures still reach error monitoring', () => {
  const error = new Error('renderer failed');
  const originalTour = tourBridge.getState();
  renderer.error = error;
  onTestFinished(() => {
    renderer.error = null;
    captureGlobeError.mockClear();
    tourBridge.setState(originalTour);
  });
  render(<GlobeMount />, { onCaughtError: () => {} });
  expect(captureGlobeError).toHaveBeenCalledExactlyOnceWith(error);
});

test('keeps the globe and its shuffle control when the renderer initializes', () => {
  render(<GlobeMount />);
  expect(screen.getByLabelText('Globe')).toBeTruthy();
  expect(screen.getByRole('button', { name: /surprise me/i })).toBeTruthy();
  expect(captureGlobeError).not.toHaveBeenCalled();
});

test('the picker finds and opens a playlist-only country without adding it to the songs shuffle', () => {
  mockPathname.value = countryPath(CODE_BR);
  const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
  onTestFinished(() => {
    pushState.mockRestore();
  });
  render(
    <>
      <CountrySelector />
      <ChartScreen
        charts={{
          ...CHARTS,
          countries: {
            ...CHARTS.countries,
            fr: {
              ...emptyCountry('France'),
              playlistsValid: true,
              playlists: [{ id: 'pl.france', name: 'Top France' }],
            },
            jp: emptyCountry('Japan'),
          },
        }}
      />
    </>,
  );

  expect(globeChartStore.getState().drawableCodes).not.toContain('fr');
  fireEvent.click(screen.getByRole('button', { name: /choose a country/i }));
  expect(screen.queryByRole('button', { name: 'Japan' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Europe' }));
  const search = screen.getByRole('searchbox', { name: 'Search countries' });
  fireEvent.change(search, { target: { value: 'france' } });
  fireEvent.click(screen.getByRole('button', { name: 'France' }));
  expect(pushState).toHaveBeenCalledExactlyOnceWith(null, '', '/c/fr?chart=pl.france');
});

// Plumbing only: pin the landing roll, then render without a ?cc= dependency.
function renderChartScreen(charts: ChartFile, landing: string) {
  landingPick.value = landing;
  return render(<ChartScreen charts={charts} />);
}

// A chart whose middle track has no preview, so the correct next track from #1
// is #3. Any "next" that walks a bare index would land on the unplayable #2.
const ADJ_CODE = 'zz';
// A second country whose head and tail share one preview asset (distinct songs,
// distinct Apple ids). Adjacency must locate the current track by identity: a
// previewUrl-keyed walk would find the head's index for the tail and step from
// the wrong row.
const SHARED_CODE = 'zx';
const SHARED_PREVIEW = 'https://example.com/shared.m4a';
const ADJACENCY_CHARTS: ChartFile = {
  lastUpdated: '2026-04-25T03:00:00Z',
  countries: {
    [ADJ_CODE]: {
      name: 'Chart under test',
      valid: true,
      tracks: [
        {
          rank: 1,
          name: 'Playable head',
          artist: 'Head artist',
          previewUrl: 'https://audio-ssl.itunes.apple.com/head.m4a',
          artworkUrl: 'https://is1-ssl.mzstatic.com/head.jpg',
          appleUrl: 'https://music.apple.com/x/head',
          spotifyUrl: 'https://open.spotify.com/x/head',
        },
        {
          rank: 2,
          name: 'Unplayable gap',
          artist: 'Gap artist',
          previewUrl: null,
          artworkUrl: 'https://is1-ssl.mzstatic.com/gap.jpg',
          appleUrl: 'https://music.apple.com/x/gap',
          spotifyUrl: 'https://open.spotify.com/x/gap',
        },
        {
          rank: 3,
          name: 'Playable tail',
          artist: 'Tail artist',
          previewUrl: 'https://audio-ssl.itunes.apple.com/tail.m4a',
          artworkUrl: 'https://is1-ssl.mzstatic.com/tail.jpg',
          appleUrl: 'https://music.apple.com/x/tail',
          spotifyUrl: 'https://open.spotify.com/x/tail',
        },
      ],
    },
    [SHARED_CODE]: {
      name: 'Shared-preview chart',
      valid: true,
      tracks: [
        {
          rank: 1,
          name: 'Shared head',
          artist: 'Shared head artist',
          previewUrl: SHARED_PREVIEW,
          artworkUrl: 'https://is1-ssl.mzstatic.com/sh-head.jpg',
          appleUrl: 'https://music.apple.com/x/album?i=201',
          spotifyUrl: 'https://open.spotify.com/x/sh-head',
        },
        {
          rank: 2,
          name: 'Shared tail',
          artist: 'Shared tail artist',
          previewUrl: SHARED_PREVIEW,
          artworkUrl: 'https://is1-ssl.mzstatic.com/sh-tail.jpg',
          appleUrl: 'https://music.apple.com/x/album?i=202',
          spotifyUrl: 'https://open.spotify.com/x/sh-tail',
        },
      ],
    },
  },
};

// The end-of-chart roll draws from the full country universe, so a roll target
// must be keyed by a real country code. With no visits every pool weight is 1
// and r=0 draws the first non-excluded pool entry, so pinning Math.random to 0
// makes each landing deterministic: the first universe entry, then (once it is
// excluded by a failed attempt) the next, and so on.
const DRAW_1 = COUNTRIES[0].code;
const DRAW_2 = COUNTRIES[1].code;
const DRAW_3 = COUNTRIES[2].code;

// No `i=` id on appleUrl, so track identity falls back to artist+name; unique
// names keep every fixture track distinct across countries.
function rollTrack(rank: number, name: string, previewUrl: string | null): Track {
  return {
    rank,
    name,
    artist: `${name} artist`,
    previewUrl,
    artworkUrl: 'https://is1-ssl.mzstatic.com/roll.jpg',
    appleUrl: 'https://music.apple.com/x/roll',
    spotifyUrl: 'https://open.spotify.com/x/roll',
  };
}

function rollCountry(tracks: Track[]): Country {
  return { name: 'Roll fixture chart', valid: true, tracks };
}

// A leading preview-less track, so a roll must land on the first *playable*
// track, not row one.
const LANDING_START = 'Landing start';
const ROLL_CHARTS: ChartFile = {
  ...ADJACENCY_CHARTS,
  countries: {
    ...ADJACENCY_CHARTS.countries,
    [DRAW_1]: rollCountry([
      rollTrack(1, 'Landing gap', null),
      rollTrack(2, LANDING_START, 'https://example.com/landing-2.m4a'),
      rollTrack(3, 'Landing follow-up', 'https://example.com/landing-3.m4a'),
    ]),
  },
};

// The first draw has no playable track, so the roll must redraw past it.
const REDRAW_START = 'Redraw start';
const REDRAW_CHARTS: ChartFile = {
  ...ADJACENCY_CHARTS,
  countries: {
    ...ADJACENCY_CHARTS.countries,
    [DRAW_1]: rollCountry([rollTrack(1, 'Silent one', null), rollTrack(2, 'Silent two', null)]),
    [DRAW_2]: rollCountry([rollTrack(1, REDRAW_START, 'https://example.com/redraw-1.m4a')]),
  },
};

function playingRank(container: HTMLElement): string | null {
  return container.querySelector('li[data-state="playing"]')?.getAttribute('data-rank') ?? null;
}

// Render the chart, start the head track, run one "advance" gesture, and report
// the rank left playing.
function advanceFromHead(advance: () => void): string | null {
  audioEngine.reset();
  const { container, unmount } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Play preview of Playable head by Head artist',
    }),
  );
  advance();
  const rank = playingRank(container);
  unmount();
  return rank;
}

describe('ChartScreen', () => {
  let replaceState: MockInstance<History['replaceState']>;

  beforeEach(() => {
    mockSearchParams.value = new URLSearchParams();
    replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    replaceState.mockRestore();
  });

  test('Space on the scrollable country list stays available for scrolling without starting playback', () => {
    audioEngine.reset();
    const { container } = renderChartScreen(REDRAW_CHARTS, DRAW_2);
    render(<CountrySelector />);
    fireEvent.click(screen.getByRole('button', { name: /choose a country/i }));
    const viewport = screen.getByRole('group', { name: 'Map and country list' });
    act(() => viewport.focus());

    expect(fireEvent.keyDown(viewport, { code: 'Space', key: ' ' })).toBe(true);
    expect(playingRank(container)).toBeNull();
  });

  test('Space with nothing loaded plays the first playable row of the chart on screen', () => {
    audioEngine.reset();
    const { container } = renderChartScreen(REDRAW_CHARTS, DRAW_2);

    const handled = !fireEvent.keyDown(document.body, { code: 'Space' });

    expect(handled).toBe(true);
    expect(playingRank(container)).toBe('1');
  });

  test('Space toggles the same preview after a pointer dismisses Volume', async () => {
    audioEngine.reset();
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', { name: 'Play preview of Playable head by Head artist' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Volume' }), { detail: 1 });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('slider')));

    const backdrop = screen.getByTestId('volume-backdrop');
    const focus = HTMLElement.prototype.focus;
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      // Happy DOM ignores preventScroll, but Base UI probes support before restoring focus.
      focus.call(this, { preventScroll: options?.preventScroll });
    });
    onTestFinished(() => focusSpy.mockRestore());
    fireEvent.pointerDown(backdrop, { pointerType: 'mouse' });
    fireEvent.click(backdrop, { detail: 1 });
    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());

    expect(playingRank(container)).toBe('1');
    expect(
      fireEvent.keyDown(document.activeElement ?? document.body, { code: 'Space', key: ' ' }),
    ).toBe(false);
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.getByRole('button', { name: 'Play preview of Playable head' })).toBeDefined();
    fireEvent.keyDown(document.activeElement ?? document.body, { code: 'Space', key: ' ' });
    expect(playingRank(container)).toBe('1');
  });

  test('Escape returns focus to Volume so Space can activate the trigger', async () => {
    audioEngine.reset();
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', { name: 'Play preview of Playable head by Head artist' }),
    );
    const trigger = screen.getByRole('button', { name: 'Volume' });
    fireEvent.click(trigger);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('slider')));

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    expect(fireEvent.keyDown(trigger, { code: 'Space', key: ' ' })).toBe(true);
    fireEvent.click(trigger, { detail: 0 });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('slider')));
    expect(playingRank(container)).toBe('1');
  });

  test('Space with nothing loaded skips rows without a preview', () => {
    audioEngine.reset();
    const charts: ChartFile = {
      ...ADJACENCY_CHARTS,
      countries: {
        [ADJ_CODE]: {
          ...ADJACENCY_CHARTS.countries[ADJ_CODE],
          tracks: ADJACENCY_CHARTS.countries[ADJ_CODE].tracks.slice(1),
        },
      },
    };
    const { container } = renderChartScreen(charts, ADJ_CODE);

    fireEvent.keyDown(document.body, { code: 'Space' });

    expect(playingRank(container)).toBe('3');
  });

  test('Space on a chart with no playable row leaves the key to the page', () => {
    audioEngine.reset();
    const { container } = renderChartScreen(REDRAW_CHARTS, DRAW_1);

    const handled = !fireEvent.keyDown(document.body, { code: 'Space' });

    expect(handled).toBe(false);
    expect(playingRank(container)).toBeNull();
  });

  test('renders the chart for a country path arrival without touching the URL', () => {
    mockPathname.value = `/c/${CODE_US}`;

    renderChartScreen(CHARTS, CODE_BR);

    expect(screen.getAllByText(COUNTRY_US.tracks[0].name).length).toBeGreaterThan(0);
    expect(replaceState).not.toHaveBeenCalled();
  });

  test('relabels a legacy ?cc= arrival to its path form', () => {
    mockSearchParams.value = new URLSearchParams(`cc=${CODE_US}`);

    renderChartScreen(CHARTS, CODE_BR);

    expect(screen.getAllByText(COUNTRY_US.tracks[0].name).length).toBeGreaterThan(0);
    expect(replaceState).toHaveBeenCalledWith(null, '', `/c/${CODE_US}`);
  });

  test('an explicit ?cc= outranks the path segment', () => {
    mockPathname.value = `/c/${CODE_BR}`;
    mockSearchParams.value = new URLSearchParams(`cc=${CODE_US}`);

    renderChartScreen(CHARTS, CODE_BR);

    expect(screen.getAllByText(COUNTRY_US.tracks[0].name).length).toBeGreaterThan(0);
    expect(replaceState).toHaveBeenCalledWith(null, '', `/c/${CODE_US}`);
  });

  test('rolls a landing country and writes it to the URL when the URL names no country', () => {
    renderChartScreen(CHARTS, CODE_US);

    expect(screen.getAllByText(COUNTRY_US.tracks[0].name).length).toBeGreaterThan(0);
    expect(replaceState).toHaveBeenCalledWith(null, '', `/c/${CODE_US}`);
  });

  test('rolls a landing country for an invalid ?cc=', () => {
    mockSearchParams.value = new URLSearchParams('cc=xx');

    renderChartScreen(CHARTS, CODE_US);

    expect(screen.getAllByText(COUNTRY_US.tracks[0].name).length).toBeGreaterThan(0);
    expect(replaceState).toHaveBeenCalledWith(null, '', `/c/${CODE_US}`);
  });

  test('rolls a landing country for an invalid path code', () => {
    mockPathname.value = '/c/xx';

    renderChartScreen(CHARTS, CODE_US);

    expect(screen.getAllByText(COUNTRY_US.tracks[0].name).length).toBeGreaterThan(0);
    expect(replaceState).toHaveBeenCalledWith(null, '', `/c/${CODE_US}`);
  });

  test('a direct link to a pending market never rolls a different chart', () => {
    const [pending] = EXPANSION_COUNTRIES;
    globeChartStore.getState().setSelectedCountry(CODE_US);
    mockPathname.value = countryPath(pending.code);
    renderChartScreen(CHARTS, CODE_US);
    expect(screen.getByRole('status').textContent).toContain(pending.name);
    expect(globeChartStore.getState().selectedCountry).toBe(pending.code);
    expect(replaceState).not.toHaveBeenCalled();
  });

  test.each(['/', countryPath(CODE_BR)])(
    'a pending country in the query outranks the landing and path at %s',
    (path) => {
      const [pending] = EXPANSION_COUNTRIES;
      mockPathname.value = path;
      mockSearchParams.value = new URLSearchParams({ cc: pending.code.toUpperCase() });

      renderChartScreen(CHARTS, CODE_US);

      expect(screen.getByRole('status').textContent).toContain(pending.name);
      expect(globeChartStore.getState().selectedCountry).toBe(pending.code);
      expect(replaceState).toHaveBeenCalledWith(null, '', countryPath(pending.code));
    },
  );

  test('Only here shows availability guidance when a country has no charts', () => {
    const [pending] = EXPANSION_COUNTRIES;
    mockPathname.value = countryPath(pending.code);
    mockSearchParams.value = new URLSearchParams({ mode: 'only_here' });

    renderChartScreen(
      {
        ...CHARTS,
        countries: { ...CHARTS.countries, [pending.code]: emptyCountry(pending.name) },
      },
      CODE_US,
    );

    expect(screen.getByRole('status').textContent).toContain(pending.name);
    expect(screen.queryByTestId('chart-sheet')).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
  });

  test('the mini-player stays usable when back navigation opens a pending market', () => {
    audioEngine.reset();
    const { rerender } = renderChartScreen(REDRAW_CHARTS, DRAW_2);
    fireEvent.keyDown(document.body, { code: 'Space' });
    mockPathname.value = countryPath(EXPANSION_COUNTRIES[0].code);
    rerender(<ChartScreen charts={REDRAW_CHARTS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause preview of ' + REDRAW_START }));
    expect(screen.getByRole('button', { name: 'Play preview of ' + REDRAW_START })).toBeTruthy();
  });

  test('stays on a country whose chart is an empty entry', () => {
    const uncharted = COUNTRIES.find((c) => !(c.code in CHARTS.countries));
    if (!uncharted) throw new Error('the fixture charts every listed country');
    mockPathname.value = `/c/${uncharted.code}`;

    renderChartScreen(
      {
        ...CHARTS,
        countries: {
          ...CHARTS.countries,
          [uncharted.code]: emptyCountry(uncharted.name),
        },
      },
      CODE_US,
    );

    expect(globeChartStore.getState().selectedCountry).toBe(uncharted.code);
    expect(replaceState).not.toHaveBeenCalled();
  });

  test('canonicalizes an uppercase ?cc= in the URL', () => {
    mockSearchParams.value = new URLSearchParams(`cc=${CODE_US.toUpperCase()}`);

    renderChartScreen(CHARTS, CODE_BR);

    expect(screen.getAllByText(COUNTRY_US.tracks[0].name).length).toBeGreaterThan(0);
    expect(replaceState).toHaveBeenCalledWith(null, '', `/c/${CODE_US}`);
  });
});

describe('ChartScreen globe coupling', () => {
  beforeEach(() => {
    mockPathname.value = `/c/${CODE_US}`;
    audioEngine.reset();
    globeChartStore.setState({
      readMode: false,
      settleSignal: 0,
      selectedCountry: null,
      shuffleLanded: null,
    });
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('publishes the resolved URL country to the globe', () => {
    mockPathname.value = `/c/${CODE_US}`;

    renderChartScreen(CHARTS, CODE_BR);

    expect(globeChartStore.getState().selectedCountry).toBe(CODE_US);
  });

  test('publishes the countries whose entries have tracks to the globe', () => {
    renderChartScreen(
      {
        ...CHARTS,
        countries: {
          ...CHARTS.countries,
          zz: emptyCountry('Entry without tracks'),
        },
      },
      CODE_US,
    );

    expect(globeChartStore.getState().drawableCodes).toEqual(Object.keys(CHARTS.countries));
  });

  test('publishes the rolled landing country to the globe when the URL names none', () => {
    mockPathname.value = '/';

    renderChartScreen(CHARTS, CODE_BR);

    expect(globeChartStore.getState().selectedCountry).toBe(CODE_BR);
  });

  test('publishes read mode to the globe at full and clears it back at peek', () => {
    renderChartScreen(CHARTS, CODE_BR);

    expect(globeChartStore.getState().readMode).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Expand chart' }));
    expect(globeChartStore.getState().readMode).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Collapse chart' }));
    expect(globeChartStore.getState().readMode).toBe(false);
  });

  test('a settle raises a dismissed sheet back to peek', () => {
    renderChartScreen(CHARTS, CODE_BR);
    const sheet = screen.getByTestId('chart-sheet');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(sheet.dataset.snap).toBe('closed');

    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });
    expect(sheet.dataset.snap).toBe('peek');
  });

  test('a settle leaves an open sheet where it is', () => {
    renderChartScreen(CHARTS, CODE_BR);
    const sheet = screen.getByTestId('chart-sheet');

    expect(sheet.dataset.snap).toBe('peek');
    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });
    expect(sheet.dataset.snap).toBe('peek');
  });

  test('releases read mode when the chart unmounts', () => {
    const { unmount } = renderChartScreen(CHARTS, CODE_BR);
    fireEvent.click(screen.getByRole('button', { name: 'Expand chart' }));
    expect(globeChartStore.getState().readMode).toBe(true);

    unmount();
    expect(globeChartStore.getState().readMode).toBe(false);
  });

  test("a tap step latches the edge chevrons' used flag", () => {
    localStorage.clear();
    renderChartScreen(CHARTS, CODE_BR);
    expect(readRecord().used).toBe(false);

    act(() => {
      globeChartStore.getState().signalSettle('step', true);
    });

    expect(readRecord().used).toBe(true);
  });

  test('a drag landing records the drag lesson, which a list pick does not', () => {
    localStorage.clear();
    renderChartScreen(CHARTS, CODE_BR);

    act(() => {
      globeChartStore.getState().signalSettle('external', true);
    });

    expect(readTourRecord().learned).not.toContain('drag');

    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });

    expect(readTourRecord().learned).toContain('drag');
  });

  test("a landing that is not a tap step leaves the edge chevrons' flag unset", () => {
    localStorage.clear();
    renderChartScreen(CHARTS, CODE_BR);

    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });

    expect(readRecord().used).toBe(false);
  });

  test('a settle never starts audio on its own', () => {
    renderChartScreen(CHARTS, CODE_BR);

    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });

    // The mini player only mounts once a track plays; its absence after a settle
    // shows the landing selected a country without starting audio.
    expect(screen.queryByRole('button', { name: 'Reopen chart' })).toBeNull();
  });

  test('a country selection that is not a shuffle draw stays silent', () => {
    renderChartScreen(CHARTS, CODE_US);

    act(() => {
      globeChartStore.getState().setSelectedCountry(CODE_BR);
    });

    expect(screen.queryByRole('button', { name: 'Reopen chart' })).toBeNull();
  });

  test("a shuffle landing plays the drawn country's Local Gem", () => {
    const gem = selectGem(COUNTRY_BR.tracks)!.gem;
    renderChartScreen(CHARTS, CODE_US);

    act(() => {
      globeChartStore.getState().shuffleTo(CODE_BR);
    });

    // The gem of the country drawn, not of the one on screen: the shuffle plays
    // where it lands, ahead of the URL that the settle writes afterwards.
    expect(screen.getByRole('button', { name: 'Reopen chart' })).toBeTruthy();
    expect(screen.getAllByText(gem.name).length).toBeGreaterThan(0);
  });

  test('drawing back to the country still sounding leaves it playing', () => {
    const { container } = renderChartScreen(CHARTS, CODE_US);

    act(() => {
      globeChartStore.getState().shuffleTo(CODE_BR);
    });
    act(() => {
      globeChartStore.getState().setSelectedCountry(CODE_US);
    });
    act(() => {
      globeChartStore.getState().shuffleTo(CODE_BR);
    });

    // The draw excludes the country on screen, not the one being heard, so it
    // can land back on a track still sounding. A draw asks for music, never for
    // silence, so that leaves it alone rather than toggling it off.
    expect(container.querySelector('[data-paused]')).toBeNull();
  });
});

describe('ChartScreen commentary badge', () => {
  const commentaryTrack = COUNTRY_US.tracks.find((t) => t.commentary)!;
  const plainTrack = COUNTRY_US.tracks.find((t) => !t.commentary && t.previewUrl)!;

  beforeEach(() => {
    mockPathname.value = `/c/${CODE_US}`;
    audioEngine.reset();
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('no badge renders while the playing track has no commentary', () => {
    renderChartScreen(CHARTS, CODE_US);

    fireEvent.click(
      screen.getByRole('button', {
        name: `Play preview of ${plainTrack.name} by ${plainTrack.artist}`,
      }),
    );

    expect(screen.queryByRole('button', { name: /why this track is trending/i })).toBeNull();
  });

  test("the badge reopens the sheet and expands the now-playing row's commentary card", () => {
    renderChartScreen(CHARTS, CODE_US);
    const sheet = screen.getByTestId('chart-sheet');
    fireEvent.click(
      screen.getByRole('button', {
        name: `Play preview of ${commentaryTrack.name} by ${commentaryTrack.artist}`,
      }),
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(sheet.dataset.snap).toBe('closed');

    fireEvent.click(screen.getByRole('button', { name: /why this track is trending/i }));

    expect(sheet.dataset.snap).toBe('peek');
    expect(
      screen.getByRole('button', {
        expanded: true,
        name: (name) => name.includes(commentaryTrack.commentary!.lead),
      }),
    ).toBeDefined();
  });
});

describe('ChartScreen edge chevrons', () => {
  // No tour owed this visit, and the user has dragged: the state the chevrons wait for.
  const concludeTour = () => writeTourRecord({ learned: ['drag'], shows: 0, dismissed: true });

  beforeEach(() => {
    mockPathname.value = `/c/${CODE_US}`;
    localStorage.clear();
    audioEngine.reset();
    // The chevrons are touch-only; without a coarse pointer they'd stay hidden
    // for that reason instead of the one under test.
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query.includes('coarse'),
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('the chevrons stay hidden while the tour still has gestures to teach', () => {
    renderChartScreen(CHARTS, CODE_US);

    expect(screen.queryByTestId('edge-chevrons')).toBeNull();
  });

  test('the chevrons wait for a first drag, even with no tour owed', () => {
    writeTourRecord({ learned: [], shows: 0, dismissed: true });
    renderChartScreen(CHARTS, CODE_US);

    expect(screen.queryByTestId('edge-chevrons')).toBeNull();

    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });

    expect(screen.getByTestId('edge-chevrons')).toBeTruthy();
  });

  test('the chevrons show with nothing playing once the tour has concluded', () => {
    concludeTour();

    renderChartScreen(CHARTS, CODE_US);

    expect(screen.getByTestId('edge-chevrons')).toBeTruthy();
  });

  test('the chevrons hide while the sheet covers the globe', () => {
    concludeTour();
    renderChartScreen(CHARTS, CODE_US);
    expect(screen.getByTestId('edge-chevrons')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Expand chart' }));

    expect(screen.queryByTestId('edge-chevrons')).toBeNull();
  });

  test('the first step retires the chevrons', () => {
    concludeTour();
    renderChartScreen(CHARTS, CODE_US);
    expect(screen.getByTestId('edge-chevrons')).toBeTruthy();

    act(() => {
      globeChartStore.getState().signalSettle('step', true);
    });

    expect(screen.queryByTestId('edge-chevrons')).toBeNull();
  });
});

describe('ChartScreen directional cue', () => {
  function cueDir(container: HTMLElement): string | null {
    return (
      container.querySelector('[data-track-change]')?.getAttribute('data-track-change') ?? null
    );
  }

  beforeEach(() => {
    mockPathname.value = `/c/${ADJ_CODE}`;
    audioEngine.reset();
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('starting playback carries no directional cue', () => {
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable head by Head artist',
      }),
    );

    expect(cueDir(container)).toBeNull();
  });

  test('the next button publishes the forward direction', () => {
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable head by Head artist',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Next track' }));

    expect(cueDir(container)).toBe('next');
  });

  test('the prev button publishes the backward direction', () => {
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable tail by Tail artist',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Previous track' }));

    expect(cueDir(container)).toBe('prev');
  });

  test('auto-advance publishes the forward direction through the same step', () => {
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable head by Head artist',
      }),
    );

    act(() => {
      audioEngine.end();
    });

    expect(cueDir(container)).toBe('next');
  });

  test('a direct row tap changes the track without a directional cue', () => {
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable head by Head artist',
      }),
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable tail by Tail artist',
      }),
    );

    expect(cueDir(container)).toBeNull();
  });
});

describe('ChartScreen auto-advance', () => {
  beforeEach(() => {
    mockPathname.value = `/c/${ADJ_CODE}`;
    audioEngine.reset();
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('a track ending advances to the next playable track, skipping one with no preview', () => {
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable head by Head artist',
      }),
    );
    expect(playingRank(container)).toBe('1');

    act(() => {
      audioEngine.end();
    });

    expect(playingRank(container)).toBe('3');
  });

  test('auto-advance lands on the track that pressing Next lands on', () => {
    const viaEnded = advanceFromHead(() => {
      act(() => {
        audioEngine.end();
      });
    });
    const viaNext = advanceFromHead(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Next track' }));
    });

    expect(viaEnded).toBe('3');
    expect(viaEnded).toBe(viaNext);
  });

  test('auto-advance keys on identity when two rows share one preview asset', () => {
    mockPathname.value = `/c/${SHARED_CODE}`;
    const { container } = renderChartScreen(ADJACENCY_CHARTS, SHARED_CODE);
    // Play the tail, whose preview asset also belongs to the head. A
    // previewUrl-keyed walk would resolve the current track to the head and
    // wrongly re-advance; identity resolves it to the tail, which has no next.
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Shared tail by Shared tail artist',
      }),
    );
    expect(playingRank(container)).toBe('2');

    act(() => {
      audioEngine.end();
    });

    expect(playingRank(container)).toBeNull();
  });

  test('ending the last playable track falls silent instead of wrapping to the head', () => {
    const { container } = renderChartScreen(ADJACENCY_CHARTS, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable tail by Tail artist',
      }),
    );
    expect(playingRank(container)).toBe('3');

    act(() => {
      audioEngine.end();
    });

    // With no other playable chart in the file the roll dead-stops, so the
    // chart ends in silence rather than wrapping back to the head.
    expect(playingRank(container)).toBeNull();
  });
});

describe('ChartScreen end-of-chart roll', () => {
  let replaceState: MockInstance<History['replaceState']>;

  beforeEach(() => {
    mockPathname.value = `/c/${ADJ_CODE}`;
    audioEngine.reset();
    globeChartStore.setState({
      selectedCountry: null,
      readMode: false,
      settleSignal: 0,
      visited: new Set(),
    });
    replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // A step off the eager rows waits for the deeper ones, so a roll lands only
  // once that read settles.
  async function advance(trigger: () => void) {
    await act(async () => {
      trigger();
      await vi.runAllTimersAsync();
    });
  }

  // Render the chart and start its last playable track, the seat every roll
  // begins from.
  async function playLastPlayable(charts: ChartFile) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const rendered = renderChartScreen(charts, ADJ_CODE);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Play preview of Playable tail by Tail artist',
      }),
    );
    await act(() => vi.runAllTimersAsync());
    return rendered;
  }

  function flashIcon(container: HTMLElement): Element | null {
    return container.querySelector('.skip-flash svg');
  }

  test('ending the last playable track rolls into a drawn country and plays its first playable', async () => {
    const { container } = await playLastPlayable(ROLL_CHARTS);

    await advance(() => audioEngine.end());

    expect(screen.getByText(LANDING_START)).toBeTruthy();
    expect(globeChartStore.getState().selectedCountry).toBe(DRAW_1);
    expect(replaceState).toHaveBeenCalledWith(null, '', `/c/${DRAW_1}`);
    const icon = flashIcon(container);
    expect(icon).not.toBeNull();
    expect(icon!.getAttribute('class') ?? '').not.toContain('-scale-x-100');
  });

  test('pressing next at the last playable rolls the same way the ended signal does', async () => {
    await playLastPlayable(ROLL_CHARTS);
    const next = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Next track',
    });

    expect(next.disabled).toBe(false);
    await advance(() => fireEvent.click(next));

    expect(screen.getByText(LANDING_START)).toBeTruthy();
    expect(globeChartStore.getState().selectedCountry).toBe(DRAW_1);
  });

  test('a roll leaves a dismissed sheet closed, unlike a plain settle', async () => {
    await playLastPlayable(ROLL_CHARTS);
    const sheet = screen.getByTestId('chart-sheet');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(sheet.dataset.snap).toBe('closed');

    await advance(() => audioEngine.end());
    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });

    expect(screen.getByText(LANDING_START)).toBeTruthy();
    expect(sheet.dataset.snap).toBe('closed');
  });

  test("the roll's resurface guard is one-shot: a later settle raises again", async () => {
    await playLastPlayable(ROLL_CHARTS);
    const sheet = screen.getByTestId('chart-sheet');
    fireEvent.keyDown(document, { key: 'Escape' });

    await advance(() => audioEngine.end());
    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });
    expect(sheet.dataset.snap).toBe('closed');

    act(() => {
      globeChartStore.getState().signalSettle('drag', true);
    });
    expect(sheet.dataset.snap).toBe('peek');
  });

  test('pressing next at the last playable rolls with a single forward cue', async () => {
    const { container } = await playLastPlayable(ROLL_CHARTS);

    await advance(() => fireEvent.click(screen.getByRole('button', { name: 'Next track' })));

    expect(screen.getByText(LANDING_START)).toBeTruthy();
    expect(container.querySelectorAll('.skip-flash')).toHaveLength(1);
  });

  test('a drawn chart with no playable track is redrawn until one can play', async () => {
    await playLastPlayable(REDRAW_CHARTS);

    await advance(() => audioEngine.end());

    expect(screen.getByText(REDRAW_START)).toBeTruthy();
    expect(globeChartStore.getState().selectedCountry).toBe(DRAW_2);
  });

  test('a roll draws past entries without tracks instead of spending its redraws on them', async () => {
    const withoutTracks = COUNTRIES.slice(0, MAX_ROLL_ATTEMPTS);
    const target = COUNTRIES[MAX_ROLL_ATTEMPTS].code;
    await playLastPlayable({
      ...ADJACENCY_CHARTS,
      countries: {
        ...ADJACENCY_CHARTS.countries,
        ...Object.fromEntries(withoutTracks.map((c) => [c.code, emptyCountry(c.name)])),
        [target]: rollCountry([rollTrack(1, LANDING_START, 'https://example.com/landing.m4a')]),
      },
    });

    await advance(() => audioEngine.end());

    expect(screen.getByText(LANDING_START)).toBeTruthy();
    expect(globeChartStore.getState().selectedCountry).toBe(target);
  });

  test('when every redraw fails the chart dead-stops as before', async () => {
    const { container } = await playLastPlayable(ADJACENCY_CHARTS);

    await advance(() => audioEngine.end());

    expect(playingRank(container)).toBeNull();
    expect(globeChartStore.getState().selectedCountry).toBe(ADJ_CODE);
    expect(replaceState).not.toHaveBeenCalled();
    expect(container.querySelector('.skip-flash')).toBeNull();
  });

  test("prev at the rolled-in first playable returns to the origin's last playable with a reverse cue", async () => {
    const { container } = await playLastPlayable(ROLL_CHARTS);
    await advance(() => audioEngine.end());

    fireEvent.click(screen.getByRole('button', { name: 'Previous track' }));

    expect(playingRank(container)).toBe('3');
    expect(globeChartStore.getState().selectedCountry).toBe(ADJ_CODE);
    expect(replaceState).toHaveBeenCalledWith(null, '', `/c/${ADJ_CODE}`);
    expect(flashIcon(container)!.getAttribute('class') ?? '').toContain('-scale-x-100');
  });

  test('rolling forward again after a back-roll performs a fresh draw', async () => {
    await playLastPlayable(ROLL_CHARTS);
    await advance(() => audioEngine.end());
    fireEvent.click(screen.getByRole('button', { name: 'Previous track' }));

    await advance(() => audioEngine.end());

    expect(screen.getByText(LANDING_START)).toBeTruthy();
    expect(globeChartStore.getState().selectedCountry).toBe(DRAW_1);
  });

  test('a manual country selection discards the back-roll return path', async () => {
    await playLastPlayable(ROLL_CHARTS);
    await advance(() => audioEngine.end());

    act(() => {
      globeChartStore.getState().setSelectedCountry(DRAW_3);
    });

    const prev = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Previous track',
    });
    expect(prev.disabled).toBe(true);
  });
});

// One country carrying one playlist chart, for the blocks below that exercise
// the rail, the URL, and the wait. The id is shared so a stubbed read matches
// whichever block is running.
const PL_ID = `pl.${'1'.repeat(32)}`;
const RAIL_CODE = 'br';

function chartsWithPlaylist(): ChartFile {
  const base = CHARTS.countries[RAIL_CODE];
  return {
    ...CHARTS,
    countries: {
      ...CHARTS.countries,
      [RAIL_CODE]: {
        ...base,
        playlists: [
          {
            id: PL_ID,
            name: 'A playlist chart',
          },
        ],
        playlistsValid: true,
      },
    },
  };
}

const PLAYLIST_TRACK = {
  rank: 1,
  name: 'Only on the playlist',
  artist: 'Playlist artist',
  previewUrl: null,
  artworkUrl: 'https://is1-ssl.mzstatic.com/t.jpg',
  appleUrl: 'https://music.apple.com/br/song/x?i=99',
};

/** The published shape a stubbed read returns for that playlist. */
function playlistPayload(): string {
  return JSON.stringify({
    id: PL_ID,
    lastUpdated: '2026-07-21T00:00:00.000Z',
    tracks: [PLAYLIST_TRACK],
  });
}

function playlistResponse(): Response {
  return new Response(playlistPayload(), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ChartScreen chart rail', () => {
  beforeEach(() => {
    mockPathname.value = `/c/${RAIL_CODE}`;
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => playlistResponse()),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('lists every chart the country carries without fetching any of them', () => {
    renderChartScreen(chartsWithPlaylist(), RAIL_CODE);

    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Top Songs',
      'A playlist chart',
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('opening a playlist chart replaces the list with its tracks', async () => {
    const charts = chartsWithPlaylist();
    renderChartScreen(charts, RAIL_CODE);
    const songsTrack = charts.countries[RAIL_CODE].tracks[0].name;

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'A playlist chart' }));
    });

    expect(screen.getAllByText(PLAYLIST_TRACK.name).length).toBeGreaterThan(0);
    expect(screen.queryByText(songsTrack)).toBeNull();
  });

  test('returning to the songs chart costs no second read', async () => {
    const charts = chartsWithPlaylist();
    renderChartScreen(charts, RAIL_CODE);
    const songsTrack = charts.countries[RAIL_CODE].tracks[0].name;

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'A playlist chart' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Top Songs' }));
    });

    expect(screen.getAllByText(songsTrack).length).toBeGreaterThan(0);
    expect(vi.mocked(fetch).mock.calls.length).toBe(1);
  });

  test('a country carrying no playlists renders no rail', () => {
    renderChartScreen(CHARTS, RAIL_CODE);

    expect(screen.queryByRole('tablist')).toBeNull();
  });
});

describe('ChartScreen playlist playback', () => {
  const PL_CODE = 'zz';
  const PL_FIRST = `pl.${'a'.repeat(32)}`;
  const PL_SECOND = `pl.${'b'.repeat(32)}`;
  const PL_FIRST_LABEL = 'First playlist';
  const PL_SECOND_LABEL = 'Second playlist';
  const SONGS_ONLY = 'Songs only';

  function playlistTrack(rank: number, name: string) {
    return {
      rank,
      name,
      artist: `${name} artist`,
      previewUrl: `https://audio-ssl.itunes.apple.com/${rank}-${name}.m4a`,
      artworkUrl: 'https://is1-ssl.mzstatic.com/pl.jpg',
      appleUrl: `https://music.apple.com/x/song?i=90${rank}${name.length}`,
    };
  }

  // Two tracks in the first chart so a step has somewhere to go inside it, one
  // in the second so its own end arrives immediately.
  const FIRST_HEAD = playlistTrack(1, 'First head');
  const FIRST_TAIL = playlistTrack(2, 'First tail');
  const SECOND_ONLY = playlistTrack(1, 'Second only');
  const PL_ROLLED_IN = `pl.${'c'.repeat(32)}`;
  const PL_ROLLED_IN_LABEL = 'Rolled-in playlist';
  const TRACKS_BY_CHART: Record<string, ReturnType<typeof playlistTrack>[]> = {
    [PL_FIRST]: [FIRST_HEAD, FIRST_TAIL],
    [PL_SECOND]: [SECOND_ONLY],
    [PL_ROLLED_IN]: [playlistTrack(1, 'Rolled-in only')],
  };

  function playlistEntry(id: string, name: string) {
    return {
      id,
      name,
    };
  }

  // A country carrying two playlist charts, plus a drawable country so the
  // cross-country roll past them has somewhere to land.
  const PLAYLIST_CHARTS: ChartFile = {
    lastUpdated: '2026-07-21T00:00:00Z',
    countries: {
      [PL_CODE]: {
        name: 'Country under test',
        valid: true,
        tracks: [rollTrack(1, SONGS_ONLY, 'https://example.com/songs.m4a')],
        playlists: [
          playlistEntry(PL_FIRST, PL_FIRST_LABEL),
          playlistEntry(PL_SECOND, PL_SECOND_LABEL),
        ],
        playlistsValid: true,
      },
      [DRAW_1]: rollCountry([
        { ...rollTrack(1, LANDING_START, 'https://example.com/landing.m4a'), spread: 1 },
      ]),
    },
  };

  // PLAYLIST_CHARTS with a playlist chart in the country a roll lands on, so the
  // listener can be reading another of its charts when they step back out.
  const ROLLED_IN_RAIL_CHARTS: ChartFile = {
    ...PLAYLIST_CHARTS,
    countries: {
      ...PLAYLIST_CHARTS.countries,
      [DRAW_1]: {
        ...PLAYLIST_CHARTS.countries[DRAW_1],
        playlists: [playlistEntry(PL_ROLLED_IN, PL_ROLLED_IN_LABEL)],
        playlistsValid: true,
      },
    },
  };

  beforeEach(() => {
    mockPathname.value = `/c/${PL_CODE}`;
    audioEngine.reset();
    globeChartStore.setState({
      selectedCountry: null,
      readMode: false,
      settleSignal: 0,
      visited: new Set(),
    });
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const id = decodeURIComponent(url.split('/').at(-2) ?? '');
        return new Response(
          JSON.stringify({
            id,
            lastUpdated: '2026-07-21T00:00:00.000Z',
            tracks: TRACKS_BY_CHART[id],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function openChart(label: string) {
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: label }));
    });
  }

  function playPreview(name: string, artist: string) {
    fireEvent.click(
      screen.getByRole('button', {
        name: `Play preview of ${name} by ${artist}`,
      }),
    );
  }

  // The mini-player's own transport label, which names what is playing whatever
  // the list on screen shows. A row's label names the artist as well, so the
  // one without is the mini-player's.
  const MINI_TRANSPORT = /^(Play|Pause) preview of (?!.* by ).+$/;

  function miniPlayerTrackName(): string {
    const label =
      screen.getByRole('button', { name: MINI_TRANSPORT }).getAttribute('aria-label') ?? '';
    return label.replace(/^(Play|Pause) preview of /, '');
  }

  test('a track of a playlist chart plays through the preview pipeline', async () => {
    const { container } = renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    await openChart(PL_FIRST_LABEL);

    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    expect(playingRank(container)).toBe('1');
  });

  test('next moves within the playing chart', async () => {
    const { container } = renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    fireEvent.click(screen.getByRole('button', { name: 'Next track' }));

    expect(playingRank(container)).toBe('2');
    expect(miniPlayerTrackName()).toBe(FIRST_TAIL.name);
  });

  test('tapping the mini-player returns to the playing chart, not the browsed one', async () => {
    const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
    renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    await openChart('Top Songs');
    fireEvent.click(screen.getByRole('button', { name: 'Reopen chart' }));

    // The playing chart is a playlist within the same country, so the return is
    // the chart, not merely the country: the path names the country, the query
    // the chart.
    expect(pushState).toHaveBeenLastCalledWith(null, '', chartPath(PL_CODE, PL_FIRST));
  });

  test('tapping the mini-player puts the playing chart back on screen', async () => {
    followHistoryWrites();
    const { tapMiniPlayer } = browsing();
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    await openChart('Top Songs');
    await tapMiniPlayer();

    // The selected tab, not the URL: the URL write was the half that already
    // worked while the chart on screen stayed behind.
    expect(screen.getByRole('tab', { name: PL_FIRST_LABEL }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  test('tapping the mini-player while on the playing chart writes no history', async () => {
    const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
    renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    fireEvent.click(screen.getByRole('button', { name: 'Reopen chart' }));

    // Already looking at the playing chart, so the tap only reopens the sheet.
    expect(pushState).not.toHaveBeenCalled();
  });

  test('browsing another chart leaves playback in the one it started from', async () => {
    const { container } = renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    await openChart('Top Songs');

    expect(playingRank(container)).toBeNull();
    expect(miniPlayerTrackName()).toBe(FIRST_HEAD.name);

    fireEvent.click(screen.getByRole('button', { name: 'Next track' }));

    expect(miniPlayerTrackName()).toBe(FIRST_TAIL.name);
    expect(playingRank(container)).toBeNull();
  });

  test("the end of a playlist chart continues into the country's next one", async () => {
    renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_TAIL.name, FIRST_TAIL.artist);

    await act(async () => {
      audioEngine.end();
    });

    expect(miniPlayerTrackName()).toBe(SECOND_ONLY.name);
    expect(globeChartStore.getState().selectedCountry).not.toBe(DRAW_1);
    expect(screen.getByRole('tab', { name: PL_SECOND_LABEL }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  test.each(['media pause', 'resume then pause'] as const)(
    '%s cancels auto-advance while the next chart loads',
    async (interruption) => {
      const handlers = captureMediaSessionHandlers();
      renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
      await openChart(PL_FIRST_LABEL);
      playPreview(FIRST_TAIL.name, FIRST_TAIL.artist);
      const release = holdReads();

      await act(async () => audioEngine.end());
      if (interruption === 'media pause') {
        act(() => handlers.pause?.({ action: 'pause' }));
      } else {
        fireEvent.click(screen.getByRole('button', { name: `Play preview of ${FIRST_TAIL.name}` }));
        fireEvent.click(
          screen.getByRole('button', { name: `Pause preview of ${FIRST_TAIL.name}` }),
        );
      }
      await release();

      expect(miniPlayerTrackName()).toBe(FIRST_TAIL.name);
      expect(
        screen.getByRole('button', { name: `Play preview of ${FIRST_TAIL.name}` }),
      ).toBeTruthy();
      expect(selectedTab()).toBe(PL_FIRST_LABEL);
    },
  );

  test('pausing cancels a pending continuation into another chart', async () => {
    renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_TAIL.name, FIRST_TAIL.artist);
    const release = holdReads();

    fireEvent.click(screen.getByRole('button', { name: 'Next track' }));
    fireEvent.click(screen.getByRole('button', { name: `Pause preview of ${FIRST_TAIL.name}` }));
    await release();

    expect(miniPlayerTrackName()).toBe(FIRST_TAIL.name);
    expect(screen.getByRole('button', { name: `Play preview of ${FIRST_TAIL.name}` })).toBeTruthy();
    expect(selectedTab()).toBe(PL_FIRST_LABEL);
  });

  test('a country whose playlist charts are exhausted rolls into another country', async () => {
    renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    await openChart(PL_SECOND_LABEL);
    playPreview(SECOND_ONLY.name, SECOND_ONLY.artist);

    await act(async () => {
      audioEngine.end();
    });

    expect(globeChartStore.getState().selectedCountry).toBe(DRAW_1);
    expect(miniPlayerTrackName()).toBe(LANDING_START);
  });

  test("the songs chart's end still rolls out of a country carrying playlists", async () => {
    renderChartScreen(PLAYLIST_CHARTS, PL_CODE);
    playPreview(SONGS_ONLY, `${SONGS_ONLY} artist`);

    await act(async () => {
      audioEngine.end();
    });

    expect(globeChartStore.getState().selectedCountry).toBe(DRAW_1);
    expect(miniPlayerTrackName()).toBe(LANDING_START);
  });

  // The screen reads its country from the URL, so a history write is what moves
  // it. These stand in for the router integration that re-resolves the URL in
  // the browser: the writes land in the mocked hooks, and repaint re-reads them.
  function applyUrl(url: string) {
    const [path, query = ''] = url.split('?');
    mockPathname.value = path;
    mockSearchParams.value = new URLSearchParams(query);
  }

  function followHistoryWrites() {
    vi.spyOn(window.history, 'pushState').mockImplementation((_data, _title, url) =>
      applyUrl(String(url)),
    );
    return vi
      .spyOn(window.history, 'replaceState')
      .mockImplementation((_data, _title, url) => applyUrl(String(url)));
  }

  /** The URL the mocked router hooks now resolve, as one path. */
  function urlNow(): string {
    const query = mockSearchParams.value.toString();
    return query ? `${mockPathname.value}?${query}` : mockPathname.value;
  }

  // Plumbing only: renders, and binds the two moves these tests make to the
  // repaint that carries a URL change into the tree. The country is read by the
  // outer component, which a state change inside the sheet never repaints.
  function browsing(charts: ChartFile = PLAYLIST_CHARTS) {
    const { rerender } = renderChartScreen(charts, PL_CODE);
    const repaint = async () => {
      await act(async () => {
        rerender(<ChartScreen charts={charts} />);
      });
    };
    // A URL written by something other than the screen: the globe, the country
    // selector, or the browser's back and forward buttons.
    const arriveAt = async (url: string) => {
      applyUrl(url);
      await repaint();
    };
    return {
      repaint,
      arriveAt,
      browseTo: (code: string) => arriveAt(countryPath(code)),
      tapMiniPlayer: async () => {
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Reopen chart' }));
        });
        await repaint();
      },
    };
  }

  function selectedTab(): string | null {
    return (
      screen.queryAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') === 'true')
        ?.textContent ?? null
    );
  }

  test('a country change reveals the selected songs tab without losing keyboard focus', async () => {
    followHistoryWrites();
    const { browseTo } = browsing(ROLLED_IN_RAIL_CHARTS);
    const songs = screen.getByRole('tab', { name: 'Top Songs' });
    songs.focus();
    const reveal = vi.spyOn(songs, 'scrollIntoView');

    await browseTo(DRAW_1);

    expect(selectedTab()).toBe('Top Songs');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Top Songs' }));
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });

  test('tapping the mini-player returns to a playlist playing in another country', async () => {
    followHistoryWrites();
    const { browseTo, tapMiniPlayer } = browsing();
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    await browseTo(DRAW_1);
    await tapMiniPlayer();

    expect(selectedTab()).toBe(PL_FIRST_LABEL);
    // A row of the restored chart too, since a selected tab over an empty list
    // is the shape a chart that arrived without its tracks would take.
    expect(
      screen.getByRole('button', {
        name: `Play preview of ${FIRST_TAIL.name} by ${FIRST_TAIL.artist}`,
      }),
    ).toBeTruthy();
  });

  test('tapping the mini-player returns to a songs chart playing in another country', async () => {
    followHistoryWrites();
    const { browseTo, tapMiniPlayer } = browsing();
    playPreview(SONGS_ONLY, `${SONGS_ONLY} artist`);

    await browseTo(DRAW_1);
    await tapMiniPlayer();

    expect(selectedTab()).toBe('Top Songs');
    expect(miniPlayerTrackName()).toBe(SONGS_ONLY);
  });

  test('the restored chart reaches the URL without a write correcting it', async () => {
    const replaceState = followHistoryWrites();
    const { browseTo, tapMiniPlayer } = browsing();
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    await browseTo(DRAW_1);
    replaceState.mockClear();
    await tapMiniPlayer();

    expect(urlNow()).toBe(chartPath(PL_CODE, PL_FIRST));
    // Asserted apart from the settled URL above, which a write corrected a
    // render later would still satisfy: the reset the country change runs lands
    // on the songs chart, and relabelling to it would put a path nobody asked
    // for in the address bar on the way.
    expect(replaceState).not.toHaveBeenCalledWith(null, '', chartPath(PL_CODE, SONGS_CHART));
  });

  test('a country reached without a restore opens on its songs chart', async () => {
    followHistoryWrites();
    const { browseTo } = browsing();
    await openChart(PL_FIRST_LABEL);

    await browseTo(DRAW_1);
    await browseTo(PL_CODE);

    // Returning to a country whose playlist was open leaves it on the songs
    // chart, which is where any country opens (ADR-0017). Pinned here so the
    // restore above cannot quietly become how every country change behaves.
    expect(selectedTab()).toBe('Top Songs');
  });

  test('a later arrival naming no chart opens the songs chart after a return to a playlist', async () => {
    followHistoryWrites();
    const { browseTo, tapMiniPlayer } = browsing();
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);

    await browseTo(DRAW_1);
    await tapMiniPlayer();
    await browseTo(DRAW_1);
    await browseTo(PL_CODE);

    // The return opens its chart through the URL it wrote. Were that chart to
    // stick, every later arrival at the country would open it instead of the
    // songs chart, which is ADR-0017 reversed by the back door.
    expect(selectedTab()).toBe('Top Songs');
  });

  test("a continuation that lands after a trip abroad shows the playing country's own list", async () => {
    const SHARING = 'yy';
    const SHARING_VERSION = playlistTrack(1, 'Sharing version');
    const charts: ChartFile = {
      ...PLAYLIST_CHARTS,
      countries: {
        ...PLAYLIST_CHARTS.countries,
        [SHARING]: { ...PLAYLIST_CHARTS.countries[PL_CODE], name: 'Sharing country' },
      },
    };
    // The playing country's read of the next chart waits until released, so the
    // listener can travel while it is in flight.
    let landContinuation = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const [id, cc] = url.split('/').slice(-2).map(decodeURIComponent);
        const tracks = cc === SHARING && id === PL_SECOND ? [SHARING_VERSION] : TRACKS_BY_CHART[id];
        const res = new Response(
          JSON.stringify({ id, lastUpdated: '2026-07-21T00:00:00.000Z', tracks }),
          { status: 200 },
        );
        if (cc === PL_CODE && id === PL_SECOND) {
          await new Promise<void>((resolve) => {
            landContinuation = resolve;
          });
        }
        return res;
      }),
    );
    followHistoryWrites();
    const { browseTo, tapMiniPlayer } = browsing(charts);
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_TAIL.name, FIRST_TAIL.artist);
    await browseTo(SHARING);
    await openChart(PL_SECOND_LABEL);
    await openChart('Top Songs');

    await act(async () => {
      audioEngine.end();
    });
    await tapMiniPlayer();
    await act(async () => {
      landContinuation();
    });

    expect(selectedTab()).toBe(PL_SECOND_LABEL);
    // Rows name their artist and the mini-player does not; the one row is the
    // track now playing, hence its pause label.
    expect(
      screen
        .getAllByRole('button', { name: / preview of .+ by / })
        .map((row) => row.getAttribute('aria-label')),
    ).toEqual([`Pause preview of ${SECOND_ONLY.name} by ${SECOND_ONLY.artist}`]);
  });

  // Rolls out of the country's last playlist chart into the drawn country, so
  // the return path leads back to a playlist rather than to a songs chart.
  async function rollOutOfPlaylist(repaint: () => Promise<void>) {
    await openChart(PL_SECOND_LABEL);
    playPreview(SECOND_ONLY.name, SECOND_ONLY.artist);
    await act(async () => {
      audioEngine.end();
    });
    await repaint();
  }

  test('a back-roll reopens the playing playlist in the sheet and URL', async () => {
    followHistoryWrites();
    const { repaint } = browsing();
    await rollOutOfPlaylist(repaint);

    fireEvent.click(screen.getByRole('button', { name: 'Previous track' }));
    await repaint();

    expect(miniPlayerTrackName()).toBe(SECOND_ONLY.name);
    expect(selectedTab()).toBe(PL_SECOND_LABEL);
    expect(urlNow()).toBe(chartPath(PL_CODE, PL_SECOND));
    expect(
      screen.getByRole('button', {
        name: `Pause preview of ${SECOND_ONLY.name} by ${SECOND_ONLY.artist}`,
      }),
    ).toBeTruthy();
  });

  test('a back-roll restores the playing chart and mode after browsing another playlist', async () => {
    followHistoryWrites();
    const { repaint, arriveAt } = browsing(ROLLED_IN_RAIL_CHARTS);
    await rollOutOfPlaylist(repaint);
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    await repaint();
    await openChart(PL_ROLLED_IN_LABEL);
    await arriveAt(chartPath(DRAW_1, PL_ROLLED_IN));
    expect(selectedTab()).toBe(PL_ROLLED_IN_LABEL);

    fireEvent.click(screen.getByRole('button', { name: 'Previous track' }));
    await repaint();

    expect(selectedTab()).toBe(PL_SECOND_LABEL);
    expect(urlNow()).toBe(chartPath(PL_CODE, PL_SECOND, 'only_here'));
  });

  test('an arrival naming a chart of another country opens that chart', async () => {
    followHistoryWrites();
    const { browseTo, arriveAt } = browsing();
    await openChart(PL_FIRST_LABEL);
    await browseTo(DRAW_1);

    await arriveAt(chartPath(PL_CODE, PL_FIRST));

    expect(selectedTab()).toBe(PL_FIRST_LABEL);
    expect(urlNow()).toBe(chartPath(PL_CODE, PL_FIRST));
  });

  test('an arrival naming another chart of the country on screen opens that chart', async () => {
    followHistoryWrites();
    const { arriveAt, tapMiniPlayer } = browsing();
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);
    await openChart('Top Songs');
    await tapMiniPlayer();

    await arriveAt(chartPath(PL_CODE, SONGS_CHART));

    expect(selectedTab()).toBe('Top Songs');
    expect(urlNow()).toBe(chartPath(PL_CODE, SONGS_CHART));
  });

  test('an arrival puts on the mode its URL names', async () => {
    followHistoryWrites();
    const { arriveAt } = browsing();

    await arriveAt(chartPath(PL_CODE, SONGS_CHART, 'only_here'));

    expect(screen.getByRole('button', { name: 'Only here' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(urlNow()).toBe(chartPath(PL_CODE, SONGS_CHART, 'only_here'));
  });

  // Holds every playlist read until released, so the listener can act while an
  // arrival's chart is still in flight.
  function holdReads() {
    const served = fetch;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        await held;
        return served(url);
      }),
    );
    return async () => {
      await act(async () => {
        release();
      });
    };
  }

  test('a mode switched while an arrival is read stays in the URL', async () => {
    followHistoryWrites();
    const release = holdReads();
    const { arriveAt } = browsing();
    await arriveAt(chartPath(PL_CODE, PL_FIRST));

    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    await release();
    await openChart('Top Songs');

    expect(urlNow()).toBe(chartPath(PL_CODE, SONGS_CHART, 'only_here'));
  });

  test('returning to a country abandons its earlier pending playlist selection', async () => {
    followHistoryWrites();
    const release = holdReads();
    const { browseTo } = browsing();
    await openChart(PL_FIRST_LABEL);

    await browseTo(DRAW_1);
    await browseTo(PL_CODE);
    await release();

    expect(selectedTab()).toBe('Top Songs');
    expect(urlNow()).toBe(chartPath(PL_CODE, SONGS_CHART));

    const reads = vi.mocked(fetch).mock.calls.length;
    await openChart(PL_FIRST_LABEL);

    expect(selectedTab()).toBe(PL_FIRST_LABEL);
    expect(vi.mocked(fetch).mock.calls.length).toBe(reads);
  });

  test('a chart opened while an arrival is read replaces it in the URL', async () => {
    followHistoryWrites();
    const release = holdReads();
    const { arriveAt } = browsing();
    await arriveAt(chartPath(PL_CODE, PL_FIRST));

    await openChart(PL_SECOND_LABEL);
    await release();

    expect(selectedTab()).toBe(PL_SECOND_LABEL);
    expect(urlNow()).toBe(chartPath(PL_CODE, PL_SECOND));
  });

  test('a mini-player return keeps the URL it pushed when the mode on screen has moved', async () => {
    followHistoryWrites();
    const { tapMiniPlayer } = browsing();
    await openChart(PL_FIRST_LABEL);
    playPreview(FIRST_HEAD.name, FIRST_HEAD.artist);
    await openChart('Top Songs');
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));

    await tapMiniPlayer();

    expect(selectedTab()).toBe(PL_FIRST_LABEL);
    expect(urlNow()).toBe(chartPath(PL_CODE, PL_FIRST));
  });
});

describe('ChartScreen chart in the URL', () => {
  let replaceState: MockInstance<History['replaceState']>;

  beforeEach(() => {
    replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => playlistResponse()),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    replaceState.mockRestore();
  });

  test('names the chart in the URL once one is opened', async () => {
    mockPathname.value = `/c/${RAIL_CODE}`;
    renderChartScreen(chartsWithPlaylist(), RAIL_CODE);

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'A playlist chart' }));
    });

    expect(replaceState).toHaveBeenLastCalledWith(null, '', `/c/${RAIL_CODE}?chart=${PL_ID}`);
  });

  test('a link naming a chart opens it', async () => {
    mockPathname.value = `/c/${RAIL_CODE}`;
    mockSearchParams.value = new URLSearchParams(`chart=${PL_ID}`);
    renderChartScreen(chartsWithPlaylist(), RAIL_CODE);

    await act(async () => {});

    expect(screen.getAllByText(PLAYLIST_TRACK.name).length).toBeGreaterThan(0);
  });

  test('a chart the country does not carry falls back to its songs chart', async () => {
    mockPathname.value = `/c/${RAIL_CODE}`;
    mockSearchParams.value = new URLSearchParams('chart=pl.elsewhere');
    const charts = chartsWithPlaylist();
    renderChartScreen(charts, RAIL_CODE);

    await act(async () => {});

    expect(screen.getAllByText(charts.countries[RAIL_CODE].tracks[0].name).length).toBeGreaterThan(
      0,
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', `/c/${RAIL_CODE}`);
  });

  test('a URL already naming the open chart is left alone', async () => {
    mockPathname.value = `/c/${RAIL_CODE}`;
    mockSearchParams.value = new URLSearchParams(`chart=${PL_ID}`);
    renderChartScreen(chartsWithPlaylist(), RAIL_CODE);

    await act(async () => {});

    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe('ChartScreen while a chart is read', () => {
  beforeEach(() => {
    mockPathname.value = `/c/${RAIL_CODE}`;
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('the outgoing chart stays on screen and is marked as waiting', async () => {
    let release: (() => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            release = () => resolve(playlistResponse());
          }),
      ),
    );
    const charts = chartsWithPlaylist();
    const { container } = renderChartScreen(charts, RAIL_CODE);
    const songsTrack = charts.countries[RAIL_CODE].tracks[0].name;

    fireEvent.click(screen.getByRole('tab', { name: 'A playlist chart' }));

    expect(container.querySelector('[data-chart-waiting]')).not.toBeNull();
    expect(screen.getAllByText(songsTrack).length).toBeGreaterThan(0);

    await act(async () => {
      release?.();
    });

    expect(container.querySelector('[data-chart-waiting]')).toBeNull();
  });

  test('a chart that fails to load leaves the list and stops offering itself', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    const charts = chartsWithPlaylist();
    const { container } = renderChartScreen(charts, RAIL_CODE);
    const songsTrack = charts.countries[RAIL_CODE].tracks[0].name;

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'A playlist chart' }));
    });

    expect(screen.getAllByText(songsTrack).length).toBeGreaterThan(0);
    expect(
      screen.getByRole('tab', { name: 'A playlist chart' }).getAttribute('aria-disabled'),
    ).toBe('true');
    expect(container.querySelector('[data-chart-waiting]')).toBeNull();
  });
});

describe('ChartScreen rail and panel', () => {
  beforeEach(() => {
    mockPathname.value = `/c/${RAIL_CODE}`;
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("the track list is the panel the open chart's tab controls", () => {
    renderChartScreen(chartsWithPlaylist(), RAIL_CODE);

    const panel = screen.getByRole('tabpanel');
    const open = screen.getByRole('tab', { selected: true });
    expect(panel.getAttribute('aria-labelledby')).toBe(open.id);
    expect(open.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.tabIndex).toBe(0);
  });

  test('a country with no rail exposes no panel', () => {
    renderChartScreen(CHARTS, RAIL_CODE);

    expect(screen.queryByRole('tabpanel')).toBeNull();
  });
});

describe('ChartScreen deeper rows', () => {
  const DEEP_TRACK = {
    rank: 26,
    name: 'Only past the eager rows',
    artist: 'A deeper artist',
    previewUrl: null,
    artworkUrl: 'https://is1-ssl.mzstatic.com/deep.jpg',
    appleUrl: 'https://music.apple.com/br/song/26?i=26',
    spotifyUrl: 'https://open.spotify.com/search/deep',
  };

  /** Captures the tail sentinel's observer so a test can decide when the list is read that far. */
  function stubObserver(): { reach: () => void } {
    let fire: (() => void) | null = null;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        observe(el: Element) {
          if (el.getAttribute('data-testid') !== 'chart-tail-sentinel') return;
          fire = () =>
            this.cb(
              [
                {
                  isIntersecting: true,
                  target: el,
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
    return { reach: () => fire?.() };
  }

  beforeEach(() => {
    mockPathname.value = `/c/${RAIL_CODE}`;
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('landing on a country reads nothing deeper', () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    stubObserver();

    renderChartScreen(CHARTS, RAIL_CODE);

    expect(spy).not.toHaveBeenCalled();
  });

  test('reading to the end of the chart brings in the rest', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: RAIL_CODE,
              lastUpdated: '2026-07-22T00:00:00.000Z',
              tracks: [DEEP_TRACK],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );
    const { reach } = stubObserver();
    renderChartScreen(CHARTS, RAIL_CODE);

    expect(screen.queryByText(DEEP_TRACK.name)).toBeNull();

    await act(async () => {
      reach();
    });

    expect(screen.getAllByText(DEEP_TRACK.name).length).toBeGreaterThan(0);
  });

  test('a deeper chart that will not load leaves the rows already read', async () => {
    vi.stubGlobal(
      'fetch',
      // The store failing, not a chart that simply ends: 404 is the latter, and
      // leaves the list as a chart read to its end rather than a broken one.
      vi.fn(async () => new Response('', { status: 502 })),
    );
    const { reach } = stubObserver();
    const charts = CHARTS;
    renderChartScreen(charts, RAIL_CODE);
    const eager = charts.countries[RAIL_CODE].tracks[0].name;

    await act(async () => {
      reach();
    });

    expect(screen.getAllByText(eager).length).toBeGreaterThan(0);
    expect(screen.queryByText(DEEP_TRACK.name)).toBeNull();
  });
});

describe('ChartScreen stepping past the eager rows', () => {
  const DEEP_CODE = 'dp';

  function deepTrack(rank: number, spread: number): Track {
    return {
      rank,
      name: `Deep ${rank}`,
      artist: `Deep artist ${rank}`,
      previewUrl: `https://audio-ssl.itunes.apple.com/deep-${rank}.m4a`,
      artworkUrl: 'https://is1-ssl.mzstatic.com/deep.jpg',
      appleUrl: `https://music.apple.com/x/deep-${rank}`,
      spotifyUrl: `https://open.spotify.com/x/deep-${rank}`,
      spread,
    };
  }

  // A country whose chart runs past what travelled: ranks 1 and 2 eagerly, 3 and
  // 4 only once read. Spread is set so Only here keeps 2 and 4, which are on
  // either side of the boundary.
  const AWAY_CODE = 'aw';
  const SEATED_CODE = 'sd';
  const DEEP_CHARTS: ChartFile = {
    lastUpdated: '2026-07-22T00:00:00Z',
    countries: {
      [DEEP_CODE]: {
        name: 'Deep country',
        valid: true,
        tracks: [deepTrack(1, 7), deepTrack(2, 1)],
      },
      // Somewhere else to stand while the first country's chart plays on.
      [AWAY_CODE]: {
        name: 'Away country',
        valid: true,
        tracks: [deepTrack(1, 3)],
      },
      // Lists an only-here row eagerly, so only-here has no reason to read it.
      [SEATED_CODE]: {
        name: 'Seated country',
        valid: true,
        tracks: [deepTrack(1, 1)],
      },
    },
  };
  const TAIL_ROWS = [deepTrack(3, 5), deepTrack(4, 1)];

  function stubObserver(): { reach: () => void } {
    let fire: (() => void) | null = null;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly cb: IntersectionObserverCallback) {}
        observe(el: Element) {
          if (el.getAttribute('data-testid') !== 'chart-tail-sentinel') return;
          fire = () =>
            this.cb(
              [
                {
                  isIntersecting: true,
                  target: el,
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
    return { reach: () => fire?.() };
  }

  // Only the first country's chart runs deeper; any other answers that its
  // chart ends where the payload does.
  function stubTailFetch(tracks = TAIL_ROWS, publishedAt = DEEP_CHARTS.lastUpdated) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) =>
        requestUrl(input).endsWith(`/${DEEP_CODE}`)
          ? new Response(
              JSON.stringify({
                code: DEEP_CODE,
                lastUpdated: '2026-07-22T00:00:00.000Z',
                tracks,
              }),
              {
                status: 200,
                headers: {
                  'content-type': 'application/json',
                  'x-chart-published-at': String(Date.parse(publishedAt)),
                },
              },
            )
          : new Response('', { status: 404 }),
      ),
    );
  }

  /** Holds the deeper rows back until the returned function releases them. */
  function holdTailFetch(): () => Promise<void> {
    let release: (() => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            release = () =>
              resolve(
                new Response(
                  JSON.stringify({
                    code: DEEP_CODE,
                    lastUpdated: '2026-07-22T00:00:00.000Z',
                    tracks: TAIL_ROWS,
                  }),
                  {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                  },
                ),
              );
          }),
      ),
    );
    return () =>
      act(async () => {
        release?.();
      });
  }

  /** The countries whose deeper rows were asked for, in order. */
  function tailsRead(): string[] {
    return vi
      .mocked(fetch)
      .mock.calls.map(([input]) => requestUrl(input))
      .filter((url) => url.startsWith('/api/songs/'))
      .map((url) => url.slice('/api/songs/'.length));
  }

  function play(name: string, artist: string) {
    fireEvent.click(
      screen.getByRole('button', {
        name: `Play preview of ${name} by ${artist}`,
      }),
    );
  }

  function next() {
    fireEvent.click(screen.getByRole('button', { name: 'Next track' }));
  }

  function prev() {
    fireEvent.click(screen.getByRole('button', { name: 'Previous track' }));
  }

  beforeEach(() => {
    mockPathname.value = `/c/${DEEP_CODE}`;
    audioEngine.reset();
    stubTailFetch();
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const card = {
    lead: 'An award brought listeners back.',
    tag: 'Award win',
    claim: 'why-charting' as const,
    sources: ['https://example.com/story'],
    generatedAt: DEEP_CHARTS.lastUpdated,
  };

  function playSharedTrack() {
    stubObserver();
    const charts = structuredClone(DEEP_CHARTS);
    charts.countries[AWAY_CODE].tracks[0] = {
      ...deepTrack(1, 3),
      name: ' DEEP  3 ',
      artist: 'deep artist 3',
      commentary: card,
    };
    const view = renderChartScreen(charts, DEEP_CODE);
    play('Deep 2', 'Deep artist 2');
    next();
    return view;
  }

  function tapBadge() {
    fireEvent.click(screen.getByRole('button', { name: /why this track is trending/i }));
  }

  test('the badge restores a shared track hidden by the current mode', async () => {
    const { container } = playSharedTrack();
    await waitFor(() => expect(container.querySelector('[data-rank="3"]')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    await waitFor(() => expect(container.querySelector('[data-rank="3"]')).toBeNull());
    const reads = tailsRead();

    tapBadge();

    expect(screen.getByRole('button', { name: 'Most played', pressed: true })).toBeDefined();
    expect(
      await screen.findByRole('button', {
        expanded: true,
        name: (name) => name.includes(card.lead),
      }),
    ).toBeDefined();
    expect(tailsRead()).toEqual(reads);
  });

  function holdBackgroundFlush() {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
    });
    onTestFinished(() => {
      vi.useRealTimers();
    });
  }

  test('the badge waits for a shared row before focusing and scrolling to its card', async () => {
    holdBackgroundFlush();
    const { container } = playSharedTrack();
    await act(async () => {});
    expect(container.querySelector('[data-rank="3"]')).toBeNull();
    tapBadge();
    await act(() => vi.advanceTimersByTimeAsync(35));
    expect(container.querySelector('[data-rank][inert]')).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(65));
    const row = container.querySelector('[data-rank="3"]')!;
    expect(row.hasAttribute('data-commentary-card')).toBe(true);
    expect(row.textContent).toContain(card.lead);
    const reveal = vi.spyOn(row, 'scrollIntoView');
    await act(() => vi.advanceTimersByTimeAsync(35));
    expect(reveal).toHaveBeenCalled();
    expect(tailsRead()).toEqual([DEEP_CODE]);
  });

  test('returning to a track after skipping it does not revive a pending badge tap', async () => {
    holdBackgroundFlush();
    const { container } = playSharedTrack();
    await act(async () => {});
    tapBadge();
    await act(async () => next());
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(container.querySelector('[data-rank="4"]')).not.toBeNull();
    prev();

    expect(screen.getByRole('button', { name: /why this track is trending/i })).toBeDefined();
    expect(container.querySelector('[data-commentary-card]')).toBeNull();
  });

  test('artist and title stay distinct when either contains the separator', async () => {
    const { reach } = stubObserver();
    const charts = structuredClone(DEEP_CHARTS);
    charts.countries[AWAY_CODE].tracks[0] = {
      ...deepTrack(1, 3),
      artist: 'A|B',
      name: 'C',
      commentary: card,
    };
    stubTailFetch([{ ...TAIL_ROWS[0], artist: 'A', name: 'B|C' }]);
    renderChartScreen(charts, DEEP_CODE);
    await act(async () => reach());
    expect(screen.getByText('B|C')).toBeDefined();
    expect(screen.queryByText(card.lead)).toBeNull();
  });

  test('a later chart publication cannot inherit a retired card from an open tab', async () => {
    const { reach } = stubObserver();
    const charts = structuredClone(DEEP_CHARTS);
    charts.countries[AWAY_CODE].tracks[0] = { ...TAIL_ROWS[0], rank: 1, commentary: card };
    stubTailFetch(TAIL_ROWS, '2026-08-06T00:00:00Z');
    const { container } = renderChartScreen(charts, DEEP_CODE);
    await act(async () => reach());
    expect(container.querySelector('[data-rank="3"]')?.textContent).toContain(TAIL_ROWS[0].name);
    expect(screen.queryByText(card.lead)).toBeNull();
  });

  test('the badge reveals the playing row without opening a missing card', async () => {
    stubObserver();
    const charts = structuredClone(DEEP_CHARTS);
    charts.countries[DEEP_CODE].localGem = {
      ...TAIL_ROWS[1],
      commentary: { ...card, generatedAt: '2026-07-08T00:00:00Z' },
    };
    const { container } = renderChartScreen(charts, DEEP_CODE);
    playGemCard(TAIL_ROWS[1]);
    await waitFor(() => expect(container.querySelector('[data-rank="4"]')).not.toBeNull());
    const row = container.querySelector('[data-rank="4"]')!;
    const reveal = vi.spyOn(row, 'scrollIntoView');
    tapBadge();
    await waitFor(() => expect(reveal).toHaveBeenCalled());
    expect(container.querySelector('[data-commentary-card]')).toBeNull();
    expect(container.querySelector('[data-rank][inert]')).toBeNull();
  });

  test('deeper rows ignore cards that no longer qualify at publication', async () => {
    const { reach } = stubObserver();
    const charts = structuredClone(DEEP_CHARTS);
    charts.countries[AWAY_CODE].tracks = [
      { ...TAIL_ROWS[0], rank: 1, commentary: { ...card, claim: 'what-it-is' } },
      { ...TAIL_ROWS[1], rank: 2, commentary: { ...card, generatedAt: '2026-07-08T00:00:00Z' } },
    ];
    renderChartScreen(charts, DEEP_CODE);
    await act(async () => reach());

    expect(screen.getByText(TAIL_ROWS[1].name)).toBeDefined();
    expect(screen.queryByText(card.lead)).toBeNull();
  });

  test('a deeper row shares its Local Gem card but a matching title alone gets no card', async () => {
    const { reach } = stubObserver();
    const charts = structuredClone(DEEP_CHARTS);
    charts.countries[DEEP_CODE].localGem = { ...TAIL_ROWS[1], commentary: card };
    charts.countries[AWAY_CODE].tracks[0] = {
      ...TAIL_ROWS[0],
      rank: 1,
      artist: 'Other artist',
      commentary: card,
    };
    const { container } = renderChartScreen(charts, DEEP_CODE);
    await act(async () => reach());

    expect(container.querySelector('[data-rank="4"]')?.textContent).toContain(card.lead);
    expect(container.querySelector('[data-rank="3"]')?.textContent).not.toContain(card.lead);
  });

  test('a most-played visit reads no deeper rows', async () => {
    stubObserver();
    renderChartScreen(DEEP_CHARTS, DEEP_CODE);

    await act(async () => {});

    expect(tailsRead()).toEqual([]);
  });

  test('turning on only-here reads the countries whose seat lies past the eager rows', async () => {
    stubObserver();
    renderChartScreen(DEEP_CHARTS, DEEP_CODE);

    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    await act(async () => {});

    // The away country lists no only-here row eagerly, so only its deeper rows
    // can seat a roll; the country on screen is read for its own list.
    expect(tailsRead()).toContain(AWAY_CODE);
    expect(tailsRead()).toContain(DEEP_CODE);
    expect(tailsRead()).not.toContain(SEATED_CODE);
  });

  test('starting playback reads no deeper rows', async () => {
    stubObserver();
    renderChartScreen(DEEP_CHARTS, DEEP_CODE);

    play('Deep 1', 'Deep artist 1');
    await act(async () => {});

    expect(tailsRead()).toEqual([]);
  });

  test('next off the eager rows reads the deeper ones and steps into them', async () => {
    stubObserver();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    play('Deep 2', 'Deep artist 2');

    next();
    await act(async () => {});

    expect(tailsRead()).toEqual([DEEP_CODE]);
    expect(
      screen.getByRole('button', {
        name: `Pause preview of ${TAIL_ROWS[0].name}`,
      }),
    ).toBeTruthy();
    expect(container.querySelector('.skip-flash')).not.toBeNull();
  });

  test('a media pause cancels auto-advance while deeper rows load', async () => {
    const handlers = captureMediaSessionHandlers();
    stubObserver();
    const release = holdTailFetch();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    play('Deep 2', 'Deep artist 2');

    await act(async () => audioEngine.end());
    act(() => handlers.pause?.({ action: 'pause' }));
    await release();

    expect(playingRank(container)).toBeNull();
    expect(container.querySelector('li[data-state="paused"]')?.getAttribute('data-rank')).toBe('2');
  });

  test('a natural end still auto-advances once deeper rows load', async () => {
    stubObserver();
    const release = holdTailFetch();
    renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    play('Deep 2', 'Deep artist 2');

    await act(async () => audioEngine.end());
    await release();

    expect(screen.getByRole('button', { name: 'Pause preview of Deep 3' })).toBeTruthy();
  });

  test('a pause while the deeper rows load cancels the step', async () => {
    stubObserver();
    const release = holdTailFetch();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    play('Deep 2', 'Deep artist 2');

    next();
    fireEvent.click(screen.getByRole('button', { name: 'Pause preview of Deep 2' }));
    await release();

    expect(playingRank(container)).toBeNull();
    expect(container.querySelector('li[data-state="paused"]')?.getAttribute('data-rank')).toBe('2');
  });

  test('a next pressed while paused still steps into the deeper rows', async () => {
    stubObserver();
    const release = holdTailFetch();
    renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    play('Deep 2', 'Deep artist 2');
    fireEvent.click(screen.getByRole('button', { name: 'Pause preview of Deep 2' }));

    next();
    await release();

    expect(
      screen.getByRole('button', {
        name: `Pause preview of ${TAIL_ROWS[0].name}`,
      }),
    ).toBeTruthy();
  });

  test('a track picked while the deeper rows load is not stepped away from', async () => {
    stubObserver();
    const release = holdTailFetch();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    play('Deep 2', 'Deep artist 2');

    next();
    play('Deep 1', 'Deep artist 1');
    await release();

    expect(playingRank(container)).toBe('1');
  });

  test('next pressed before the deeper rows land still steps into them', async () => {
    stubObserver();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    play('Deep 2', 'Deep artist 2');

    next();
    await act(async () => {});

    // The only eager row the mode keeps is the one playing, so without waiting
    // for the rest the step would read as the chart's end and roll away.
    expect(playingRank(container)).toBe(String(TAIL_ROWS[1].rank));
  });

  test('next continues into the rows read past the payload', async () => {
    const { reach } = stubObserver();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    await act(async () => {
      reach();
    });
    play('Deep 2', 'Deep artist 2');
    expect(playingRank(container)).toBe('2');

    next();

    expect(playingRank(container)).toBe('3');
  });

  test('next walks the mode on screen, not the rows it hides', async () => {
    const { reach } = stubObserver();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    await act(async () => {
      reach();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    play('Deep 2', 'Deep artist 2');

    next();

    // Rank 3 is on the chart but not in this mode, so the step passes over it.
    expect(playingRank(container)).toBe(String(TAIL_ROWS[1].rank));
  });

  test("a track the mode hides still steps to the mode's next row", async () => {
    const { reach } = stubObserver();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    await act(async () => {
      reach();
    });
    play('Deep 3', 'Deep artist 3');

    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    next();

    // Rank 3 is filtered away, but it is still where the listener is, so the
    // step moves on within Only here rather than reading as the chart's end and
    // rolling them out of the country.
    expect(playingRank(container)).toBe(String(TAIL_ROWS[1].rank));
  });

  test('the mode still governs a chart playing on in a country left behind', async () => {
    const { reach } = stubObserver();
    const { rerender } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    await act(async () => {
      reach();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    play('Deep 2', 'Deep artist 2');

    // Stand somewhere else; the chart playing is the one left behind.
    mockPathname.value = `/c/${AWAY_CODE}`;
    rerender(<ChartScreen charts={DEEP_CHARTS} />);
    expect(screen.getByText('Away country')).not.toBeNull();

    next();

    // The playing row is no longer on screen, so the mini-player is what names
    // it. Rank 3 is hidden by the mode the listener still has on, so the step
    // lands on 4 exactly as it would have without moving.
    expect(screen.queryByText('Deep 4')).not.toBeNull();
    expect(screen.queryByText('Deep 3')).toBeNull();
  });

  test('returning by the mini-player restores the mode the track is heard in', async () => {
    vi.spyOn(window.history, 'pushState').mockImplementation((_data, _title, url) => {
      const [path, query = ''] = String(url).split('?');
      mockPathname.value = path;
      mockSearchParams.value = new URLSearchParams(query);
    });
    const { reach } = stubObserver();
    const { rerender } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    await act(async () => {
      reach();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    play('Deep 2', 'Deep artist 2');

    // Browse elsewhere and re-aim the mode there, so the mode on screen and the
    // mode playback carries have parted. The tap's URL lands in the mocked
    // router hooks, and the repaint carries it into the tree.
    mockPathname.value = `/c/${AWAY_CODE}`;
    rerender(<ChartScreen charts={DEEP_CHARTS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Most played' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reopen chart' }));
    rerender(<ChartScreen charts={DEEP_CHARTS} />);

    // The track was heard in Only here, so the return lands in it, over the Most
    // played the listener had re-aimed the screen to while away.
    expect(screen.getByRole('button', { name: 'Only here' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  test('changing the mode elsewhere leaves the playing chart in its own', async () => {
    const { reach } = stubObserver();
    const { rerender } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    await act(async () => {
      reach();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    play('Deep 2', 'Deep artist 2');

    mockPathname.value = `/c/${AWAY_CODE}`;
    rerender(<ChartScreen charts={DEEP_CHARTS} />);
    // Re-aim what is on screen; what is playing was started in the other mode.
    fireEvent.click(screen.getByRole('button', { name: 'Most played' }));
    next();

    expect(screen.queryByText('Deep 4')).not.toBeNull();
    expect(screen.queryByText('Deep 3')).toBeNull();
  });

  test('switching mode on the playing chart re-aims what next walks', async () => {
    const { reach } = stubObserver();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    await act(async () => {
      reach();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));
    play('Deep 2', 'Deep artist 2');

    // Back to the whole chart, still looking at the chart that is playing.
    fireEvent.click(screen.getByRole('button', { name: 'Most played' }));
    next();

    // Rank 3 is listed again, so it is what next reaches.
    expect(playingRank(container)).toBe('3');
  });

  test('stepping back and forth stays on the mode in front of the listener', async () => {
    const { reach } = stubObserver();
    const { container } = renderChartScreen(DEEP_CHARTS, DEEP_CODE);
    await act(async () => {
      reach();
    });
    play('Deep 1', 'Deep artist 1');
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));

    next();
    expect(playingRank(container)).toBe('2');
    next();
    expect(playingRank(container)).toBe(String(TAIL_ROWS[1].rank));
    prev();
    expect(playingRank(container)).toBe('2');

    fireEvent.click(screen.getByRole('button', { name: 'Most played' }));
    next();

    expect(playingRank(container)).toBe('3');
  });

  // The crawl's gems: one from past the eager rows that only here lists, and one
  // from the eager rows that only here does not.
  const GEM_CHARTS: ChartFile = {
    ...DEEP_CHARTS,
    countries: {
      ...DEEP_CHARTS.countries,
      [DEEP_CODE]: { ...DEEP_CHARTS.countries[DEEP_CODE], localGem: TAIL_ROWS[1] },
      [AWAY_CODE]: { ...DEEP_CHARTS.countries[AWAY_CODE], localGem: deepTrack(1, 3) },
    },
  };

  function playGemCard(track: Track) {
    fireEvent.click(
      screen.getByRole('button', {
        name: `Play the Local Gem, ${track.name} by ${track.artist}`,
      }),
    );
  }

  test('the hero card shows a gem from past the eager rows without reading them', async () => {
    stubObserver();
    renderChartScreen(GEM_CHARTS, DEEP_CODE);

    await act(async () => {});

    expect(
      screen.getByRole('button', {
        name: `Play the Local Gem, ${TAIL_ROWS[1].name} by ${TAIL_ROWS[1].artist}`,
      }),
    ).toBeTruthy();
    expect(tailsRead()).toEqual([]);
  });

  test('playing a gem from past the eager rows reads the rows around it', async () => {
    stubObserver();
    renderChartScreen(GEM_CHARTS, DEEP_CODE);

    playGemCard(TAIL_ROWS[1]);
    await act(async () => {});

    expect(tailsRead()).toEqual([DEEP_CODE]);
  });

  test('prev waits for the rows around a gem from past the eager rows', async () => {
    stubObserver();
    const release = holdTailFetch();
    renderChartScreen(GEM_CHARTS, DEEP_CODE);
    playGemCard(TAIL_ROWS[1]);

    // Stepping from the eager rows alone would land on the last of them.
    const prevButton = screen.getByRole('button', { name: 'Previous track' });
    expect(prevButton.hasAttribute('disabled')).toBe(true);
    await release();
    await waitFor(() => expect(prevButton.hasAttribute('disabled')).toBe(false));
    prev();

    expect(
      screen.getByRole('button', { name: `Pause preview of ${TAIL_ROWS[0].name}` }),
    ).toBeTruthy();
  });

  test('a media-key prev from a gem past the eager rows stays put when those rows fail to load', async () => {
    stubObserver();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 502 })),
    );
    const handlers = captureMediaSessionHandlers();
    renderChartScreen(GEM_CHARTS, DEEP_CODE);
    playGemCard(TAIL_ROWS[1]);

    await act(async () => {
      handlers.previoustrack?.({ action: 'previoustrack' });
    });

    expect(
      screen.getByRole('button', { name: `Pause preview of ${TAIL_ROWS[1].name}` }),
    ).toBeTruthy();
  });

  test('a shuffle landing on a gem the mode on screen lists keeps that mode', () => {
    stubObserver();
    renderChartScreen(GEM_CHARTS, AWAY_CODE);
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));

    act(() => {
      globeChartStore.getState().shuffleTo(DEEP_CODE);
    });

    expect(screen.getByRole('button', { name: 'Only here' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  test('a shuffle landing on a gem the mode on screen leaves out switches to most played', () => {
    stubObserver();
    renderChartScreen(GEM_CHARTS, DEEP_CODE);
    fireEvent.click(screen.getByRole('button', { name: 'Only here' }));

    act(() => {
      globeChartStore.getState().shuffleTo(AWAY_CODE);
    });

    expect(screen.getByRole('button', { name: 'Most played' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});
