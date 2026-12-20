import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';

import { ESCAPE_LAYER, useEscapeLayer } from '@/components/use-escape-layer';
import { SONGS_CHART } from '@/lib/chart-ref';
import { EXPANSION_COUNTRIES } from '@/lib/expansion-countries';
import { globeChartStore } from '@/lib/globe-chart-store';
import { tourBridge } from '@/lib/tour-bridge';

import { CountrySelector } from './country-selector';

const openDrawer = () => fireEvent.click(screen.getByRole('button', { name: /choose a country/i }));
const openList = () => {
  openDrawer();
  fireEvent.click(screen.getByRole('button', { name: 'All countries' }));
};
const searchBox = () => screen.getByRole('searchbox', { name: 'Search countries' });
const songsCharts = (...codes: string[]) => new Map(codes.map((code) => [code, SONGS_CHART]));

// Lets queued focus and dismissal work run, so a check that nothing moved is not premature.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

const queryList = () => screen.queryByRole('navigation', { name: 'Countries' });

// A real key press targets the focused element, or the body when nothing is.
const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

// Moves focus as the Tab key does: to the next tabbable element in document order.
function pressTab() {
  const tabbable = Array.from(
    document.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])'),
  ).filter((el) => !el.matches(':disabled') && !el.closest('[hidden], [inert]'));
  const next = tabbable[tabbable.indexOf(document.activeElement as HTMLElement) + 1];
  act(() => next?.focus());
}

type Rank = (typeof ESCAPE_LAYER)[keyof typeof ESCAPE_LAYER];

function OtherLayer({ rank, onEscape }: { rank: Rank; onEscape: () => void }) {
  useEscapeLayer(true, rank, onEscape);
  return null;
}

describe('CountrySelector', () => {
  let pushState: MockInstance<History['pushState']>;
  let replaceState: MockInstance<History['replaceState']>;

  beforeEach(() => {
    globeChartStore.setState({ selectedCountry: 'br', readMode: false, pickerCharts: null });
    pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
    replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    globeChartStore.setState({
      selectedCountry: null,
      readMode: false,
      pickerCharts: null,
      visited: new Set(),
    });
    pushState.mockRestore();
    replaceState.mockRestore();
  });

  test('labels the toggle with the current country and starts collapsed', () => {
    render(<CountrySelector />);

    const toggle = screen.getByRole('button', {
      name: /currently showing Brazil/i,
    });

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.hasAttribute('aria-haspopup')).toBe(false);
    expect(screen.queryByRole('navigation', { name: 'Countries' })).toBeNull();
  });

  test('while open, the toggle names the list it controls', () => {
    render(<CountrySelector />);
    const toggle = screen.getByRole('button', { name: /currently showing Brazil/i });

    openList();

    const controlled = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(controlled).toBe(screen.getByRole('navigation', { name: 'Countries' }));
  });

  test('shows the current country on the map and toggles a continent filter on the full list', () => {
    render(<CountrySelector />);
    openDrawer();

    const map = screen.getByRole('group', { name: 'Regions on the world map' });
    expect(
      within(map)
        .getAllByRole('button')
        .filter((button) => button.hasAttribute('aria-pressed'))
        .map((button) => button.textContent),
    ).toEqual(['Americas', 'Europe', 'Africa', 'Asia', 'Oceania']);
    expect(within(map).getByRole('img', { name: 'Current country on map: Brazil' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'France' })).toBeDefined();

    fireEvent.click(within(map).getByRole('button', { name: 'Europe' }));

    expect(within(map).getByRole('button', { name: 'Europe' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'France' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Japan' })).toBeNull();

    fireEvent.click(within(map).getByRole('button', { name: 'Europe' }));
    expect(screen.getByRole('button', { name: 'Japan' })).toBeDefined();
  });

  test('tapping land and chart highlights toggles the same filter without changing the chart', () => {
    globeChartStore.setState({ pickerCharts: songsCharts('br', 'fr', 'jp') });
    render(<CountrySelector />);
    openDrawer();

    const map = screen.getByRole('group', { name: 'Regions on the world map' });
    const filter = within(map).getByRole('button', { name: 'Europe' });
    const land = map.querySelector('use[href$="#Europe"]')!;
    fireEvent.click(map.querySelector('use[href$="#fr"]')!);
    expect(filter.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Japan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'France' })).toBeDefined();

    fireEvent.pointerOver(map.querySelector('use[href$="#jp"]')!, { pointerType: 'mouse' });
    expect(land.classList.contains('fill-aurora/50')).toBe(true);
    fireEvent.click(land);
    expect(land.classList.contains('fill-aurora/50')).toBe(false);
    expect(filter.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Japan' })).toBeDefined();
    expect(pushState).not.toHaveBeenCalled();
    expect(globeChartStore.getState().selectedCountry).toBe('br');
  });

  test('focus previews a region without filtering countries or moving the current marker', () => {
    render(<CountrySelector />);
    openDrawer();

    const map = screen.getByRole('group', { name: 'Regions on the world map' });
    const filter = within(map).getByRole('button', { name: 'Europe' });
    const land = map.querySelector('use[href$="#Europe"]')!;
    act(() => filter.focus());
    expect(land.classList.contains('fill-aurora/50')).toBe(true);
    expect(filter.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Japan' })).toBeDefined();
    expect(within(map).getByRole('img', { name: 'Current country on map: Brazil' })).toBeDefined();

    act(() => filter.blur());
    expect(land.classList.contains('fill-aurora/50')).toBe(false);
  });

  test('map coverage tracks published charts, including playlist-only markets', () => {
    render(<CountrySelector />);
    openDrawer();
    const map = screen.getByRole('group', { name: 'Regions on the world map' });
    const highlights = () =>
      [...map.querySelectorAll('use[href*="#"]')]
        .map((node) => node.getAttribute('href')!.split('#')[1])
        .filter((id) => id.length === 2);
    expect(highlights()).toEqual([]);
    act(() =>
      globeChartStore.setState({
        pickerCharts: new Map([
          ['fr', SONGS_CHART],
          ['sg', 'pl.example'],
        ]),
      }),
    );
    expect(highlights()).toEqual(['fr', 'sg']);
    act(() => globeChartStore.setState({ pickerCharts: new Map() }));
    expect(highlights()).toEqual([]);
  });

  test('random replaces history and records the draw even without the globe', () => {
    globeChartStore.setState({ pickerCharts: songsCharts('br', 'jp') });
    tourBridge.getState().setGlobeStatus('unavailable');
    try {
      render(<CountrySelector />);
      openDrawer();
      fireEvent.click(screen.getByRole('button', { name: 'Random country' }));
      expect(pushState).not.toHaveBeenCalled();
      expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/c/jp');
      expect(globeChartStore.getState().visited.has('jp')).toBe(true);
      expect(globeChartStore.getState().selectedCountry).toBe('jp');
    } finally {
      tourBridge.getState().setGlobeStatus('loading');
    }
  });

  test('keeps the current marker separate from the region controls', () => {
    globeChartStore.setState({ selectedCountry: 'fr' });
    render(<CountrySelector />);
    openDrawer();

    const map = screen.getByRole('group', { name: 'Regions on the world map' });
    const marker = within(map).getByRole('img', { name: 'Current country on map: France' });
    const europe = within(map).getByRole('button', { name: 'Europe' });
    expect(marker.parentElement?.contains(europe)).toBe(false);
    expect(marker.className).toContain('pointer-events-none');
    fireEvent.click(europe);
    expect(europe.getAttribute('aria-pressed')).toBe('true');
  });

  test('random country is disabled when there is no other chart market', () => {
    globeChartStore.setState({ pickerCharts: songsCharts('br') });
    render(<CountrySelector />);
    openDrawer();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Random country' }).disabled).toBe(
      true,
    );
  });

  test('hover previews only with a ready globe and restores the selected country on leave', () => {
    const media = window.matchMedia.bind(window);
    let reducedMotion = false;
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
      Object.defineProperty(media(query), 'matches', {
        value:
          query === '(any-hover: hover)' ||
          (query === '(prefers-reduced-motion: reduce)' && reducedMotion),
      }),
    );
    try {
      render(<CountrySelector />);
      openDrawer();
      const france = screen.getByRole('button', { name: 'France' });
      const hover = () => fireEvent.pointerOver(france, { pointerType: 'mouse', buttons: 0 });
      tourBridge.getState().setGlobeStatus('unavailable');
      hover();
      expect(globeChartStore.getState().previewCountry).toBeNull();
      fireEvent.pointerOut(france, { pointerType: 'mouse' });
      tourBridge.getState().setGlobeStatus('ready');
      fireEvent.pointerOver(france, { pointerType: 'touch', buttons: 0 });
      expect(globeChartStore.getState().previewCountry).toBeNull();
      fireEvent.pointerOut(france, { pointerType: 'touch' });
      reducedMotion = true;
      hover();
      expect(globeChartStore.getState().previewCountry).toBeNull();
      fireEvent.pointerOut(france, { pointerType: 'mouse' });
      reducedMotion = false;
      hover();
      expect(globeChartStore.getState().previewCountry).toBe('fr');
      expect(globeChartStore.getState().selectedCountry).toBe('br');
      expect(pushState).not.toHaveBeenCalled();
      fireEvent.pointerOut(france, { pointerType: 'mouse' });
      expect(globeChartStore.getState().previewCountry).toBeNull();
    } finally {
      matchMedia.mockRestore();
      tourBridge.getState().setGlobeStatus('loading');
    }
  });

  test('positions the country panel below the start of its trigger', async () => {
    render(<CountrySelector />);
    openDrawer();

    const panel = await screen.findByRole('navigation', { name: 'Countries' });
    expect(panel.getAttribute('data-side')).toBe('bottom');
    expect(panel.getAttribute('data-align')).toBe('start');
  });

  test('search combines with the continent filter and Enter opens the only matching country', async () => {
    render(<CountrySelector />);
    openDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Europe' }));

    fireEvent.change(searchBox(), { target: { value: 'COTE D’IVOIRE' } });
    expect(screen.queryByRole('button', { name: /Côte d.Ivoire/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Europe' }));
    expect(screen.getByRole('button', { name: /Côte d.Ivoire/i })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'France' })).toBeNull();

    fireEvent.keyDown(searchBox(), { key: 'Enter' });

    expect(pushState).toHaveBeenCalledExactlyOnceWith(null, '', '/c/ci');
    await waitFor(() => expect(queryList()).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: /choose a country/i }),
      ),
    );
  });

  test('distinguishes an unavailable region from an empty search', () => {
    globeChartStore.setState({ pickerCharts: songsCharts('jp') });
    render(<CountrySelector />);
    openDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Europe' }));
    expect(screen.getByText('No charts in this region yet')).toBeDefined();
    fireEvent.change(searchBox(), { target: { value: 'France' } });
    expect(screen.getByText('No matching countries')).toBeDefined();
  });

  test('no matches can be cleared back to the map while keeping search focus', () => {
    render(<CountrySelector />);
    openDrawer();
    fireEvent.change(searchBox(), { target: { value: 'no such place' } });
    expect(screen.getByText('No matching countries')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Clear country search' }));

    expect(screen.queryByText('No matching countries')).toBeNull();
    expect(screen.getByRole('group', { name: 'Regions on the world map' })).toBeDefined();
    expect(document.activeElement).toBe(searchBox());
  });

  test('shows all countries until chart data arrives, then keeps listed chart markets and the current country', () => {
    render(<CountrySelector />);
    openList();
    expect(screen.getByRole('button', { name: 'France' })).toBeDefined();

    const [pending] = EXPANSION_COUNTRIES;
    expect(screen.queryByRole('button', { name: pending.name })).toBeNull();
    act(() => globeChartStore.getState().setPickerCharts(songsCharts('jp', pending.code)));
    expect(screen.getByRole('button', { name: pending.name })).toBeDefined();

    expect(screen.queryByRole('button', { name: 'France' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Japan' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Brazil' }).getAttribute('aria-current')).toBe(
      'true',
    );
  });

  test('opens a Countries landmark of named country buttons', () => {
    render(<CountrySelector />);

    openList();

    const nav = screen.getByRole('navigation', { name: 'Countries' });
    expect(within(nav).getByRole('button', { name: 'France' })).toBeDefined();
    expect(within(nav).getByRole('button', { name: 'Japan' })).toBeDefined();
  });

  test('groups the countries into labeled continent regions', () => {
    render(<CountrySelector />);
    openList();

    const americas = screen.getByRole('group', { name: 'Americas' });
    expect(within(americas).getByRole('button', { name: 'Brazil' })).toBeDefined();
    for (const region of ['Americas', 'Europe', 'Africa', 'Asia', 'Oceania']) {
      expect(screen.getByRole('group', { name: region })).toBeDefined();
    }
  });

  test('selecting a country drives the globe via the store and announces it', () => {
    render(<CountrySelector />);
    openList();

    fireEvent.click(screen.getByRole('button', { name: 'France' }));

    expect(globeChartStore.getState().selectedCountry).toBe('fr');
    expect(screen.getByRole('status').textContent).toContain('France');
  });

  test('each pick pushes its own entry, so back walks the picks in reverse', () => {
    render(<CountrySelector />);
    openList();

    fireEvent.click(screen.getByRole('button', { name: 'France' }));
    openList();
    fireEvent.click(screen.getByRole('button', { name: 'Japan' }));

    expect(pushState).toHaveBeenNthCalledWith(1, null, '', '/c/fr');
    expect(pushState).toHaveBeenNthCalledWith(2, null, '', '/c/jp');
    expect(replaceState).not.toHaveBeenCalled();
  });

  test('picking the country already showing spends no history entry', () => {
    render(<CountrySelector />);
    openList();

    fireEvent.click(screen.getByRole('button', { name: 'Brazil' }));

    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('Brazil');
  });

  test('closes after selecting so the new chart is not covered', async () => {
    render(<CountrySelector />);
    openList();

    fireEvent.click(screen.getByRole('button', { name: 'France' }));
    await waitFor(() => expect(queryList()).toBeNull());
  });

  test('opening moves focus into the panel', async () => {
    render(<CountrySelector />);
    const toggle = screen.getByRole('button', { name: /choose a country/i });
    act(() => toggle.focus());

    fireEvent.click(toggle);

    await screen.findByRole('navigation', { name: 'Countries' });
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close country list' }));
  });

  test('Escape closes the list and returns focus to the toggle', async () => {
    render(<CountrySelector />);
    const toggle = screen.getByRole('button', { name: /choose a country/i });
    openList();
    act(() => searchBox().focus());

    pressEscape();

    await waitFor(() => expect(queryList()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  test('with the list open over the sheet, one Escape closes only the list', async () => {
    const sheetEscape = vi.fn();
    render(
      <>
        <OtherLayer rank={ESCAPE_LAYER.sheet} onEscape={sheetEscape} />
        <CountrySelector />
      </>,
    );
    openList();

    pressEscape();

    await waitFor(() => expect(queryList()).toBeNull());
    expect(sheetEscape).not.toHaveBeenCalled();
  });

  test('with the tour up, one Escape closes only the tour', async () => {
    const tourEscape = vi.fn();
    render(
      <>
        <OtherLayer rank={ESCAPE_LAYER.tour} onEscape={tourEscape} />
        <CountrySelector />
      </>,
    );
    openList();

    pressEscape();
    await settle();

    expect(tourEscape).toHaveBeenCalledTimes(1);
    expect(queryList()).not.toBeNull();
  });

  test('the close button closes the list and returns focus to the toggle', async () => {
    render(<CountrySelector />);
    const toggle = screen.getByRole('button', { name: /choose a country/i });
    fireEvent.click(toggle);

    fireEvent.click(screen.getByRole('button', { name: /close country list/i }));

    await waitFor(() => expect(queryList()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  test('tabbing past the last country keeps focus in the panel', async () => {
    render(<CountrySelector />);
    openList();
    const pills = within(await screen.findByRole('navigation', { name: 'Countries' })).getAllByRole(
      'button',
    );
    const after = document.createElement('button');
    document.body.appendChild(after);
    act(() => pills[pills.length - 1].focus());

    pressTab();

    await waitFor(() => expect(queryList()?.contains(document.activeElement)).toBe(true));
    await settle();
    expect(document.activeElement).not.toBe(after);
    after.remove();
  });

  test('a tap on the backdrop dismisses the list without choosing a country', async () => {
    render(<CountrySelector />);
    openDrawer();
    const backdrop = screen.getByTestId('country-scrim');
    fireEvent.pointerDown(backdrop, { pointerType: 'mouse' });
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    await waitFor(() => expect(queryList()).toBeNull());
    expect(globeChartStore.getState().selectedCountry).toBe('br');
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
  });

  test('interacting outside dismisses the drawer without blocking the outside action', async () => {
    const outside = vi.fn();
    render(
      <>
        <CountrySelector />
        <button type="button" onClick={outside}>
          Outside drawer
        </button>
      </>,
    );
    const target = screen.getByRole('button', { name: 'Outside drawer' });
    openList();
    fireEvent.pointerDown(target, { pointerType: 'mouse' });
    fireEvent.mouseDown(target);
    act(() => target.focus());
    fireEvent.click(target);

    await waitFor(() => expect(queryList()).toBeNull());
    expect(outside).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(target);
  });

  test("in read mode the badge is inert and non-interactive, off the sheet's grip", () => {
    globeChartStore.setState({ readMode: true });

    render(<CountrySelector />);

    const region = screen.getByTestId('country-toggle-region');
    expect(region.getAttribute('inert')).not.toBeNull();
    expect(region.className).toContain('pointer-events-none');
  });

  test('leaving read mode restores the badge to interactive', () => {
    globeChartStore.setState({ readMode: false });

    render(<CountrySelector />);

    const region = screen.getByTestId('country-toggle-region');
    expect(region.getAttribute('inert')).toBeNull();
    expect(region.className).not.toContain('pointer-events-none');
  });

  test('tells the tour whether the list is on screen, including when read mode closes it', () => {
    render(<CountrySelector />);

    openList();

    expect(tourBridge.getState().countryListOpen).toBe(true);

    act(() => {
      globeChartStore.setState({ readMode: true });
    });

    expect(tourBridge.getState().countryListOpen).toBe(false);
  });
});
