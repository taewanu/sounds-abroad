import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { SONGS_CHART } from '@/lib/chart-ref';
import type { Playlist } from '@/lib/chart-schema';

import { ChartRail } from './chart-rail';
import { CHART_PANEL_ID, SONGS_CHART_LABEL } from './chart-tabs';

function playlist(id: string, name: string): Playlist {
  return {
    id,
    name,
  };
}

const PLAYLISTS = [playlist('pl.a', 'First playlist'), playlist('pl.b', 'Second playlist')];

function renderRail(overrides: Partial<Parameters<typeof ChartRail>[0]> = {}) {
  const onOpen = vi.fn();
  render(
    <ChartRail
      countryCode="jp"
      playlists={PLAYLISTS}
      current={SONGS_CHART}
      pending={null}
      failed={new Set()}
      onOpen={onOpen}
      {...overrides}
    />,
  );
  return { onOpen };
}

async function pressKey(key: string) {
  fireEvent.keyDown(document.activeElement as HTMLElement, { key });
  // Base UI moves focus in a microtask after the keydown.
  await act(async () => {});
}

test('lists the songs chart first, then the playlists as published', () => {
  renderRail();

  const names = screen.getAllByRole('tab').map((tab) => tab.textContent);
  expect(names).toEqual([SONGS_CHART_LABEL, 'First playlist', 'Second playlist']);
});

test('marks the chart on screen as selected', () => {
  renderRail({ current: 'pl.b' });

  expect(screen.getByRole('tab', { name: 'Second playlist' }).getAttribute('aria-selected')).toBe(
    'true',
  );
  expect(screen.getByRole('tab', { name: SONGS_CHART_LABEL }).getAttribute('aria-selected')).toBe(
    'false',
  );
});

test('reveals the selected tab when playback changes charts without moving focus', () => {
  const props = {
    countryCode: 'jp',
    playlists: PLAYLISTS,
    pending: null,
    failed: new Set<string>(),
    onOpen: vi.fn(),
  };
  const { rerender } = render(<ChartRail {...props} current={SONGS_CHART} />);
  const tab = screen.getByRole('tab', { name: 'Second playlist' });
  const reveal = vi.spyOn(tab, 'scrollIntoView');

  rerender(<ChartRail {...props} current="pl.b" />);

  expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  expect(document.activeElement).not.toBe(tab);
});

test('marks a chart asked for as selected before its tracks arrive', () => {
  renderRail({ current: SONGS_CHART, pending: 'pl.a' });

  expect(screen.getByRole('tab', { name: 'First playlist' }).getAttribute('aria-selected')).toBe(
    'true',
  );
});

test('asks to open the chart that was tapped', () => {
  const { onOpen } = renderRail();

  fireEvent.click(screen.getByRole('tab', { name: 'Second playlist' }));

  expect(onOpen).toHaveBeenCalledWith('pl.b');
});

test('a chart that would not load stops offering itself', () => {
  const { onOpen } = renderRail({ failed: new Set(['pl.a']) });

  const tab = screen.getByRole('tab', { name: 'First playlist' });
  expect(tab.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(tab);

  expect(onOpen).not.toHaveBeenCalled();
});

test('a country with no playlists renders no rail', () => {
  renderRail({ playlists: [] });

  expect(screen.queryByRole('tablist')).toBeNull();
});

test('the rail is one tab stop, on the chart that is open', () => {
  renderRail({ current: 'pl.a' });

  const stops = screen
    .getAllByRole('tab')
    .filter((tab) => tab.tabIndex === 0)
    .map((tab) => tab.textContent);

  expect(stops).toEqual(['First playlist']);
});

test('arrow keys move focus along the rail and wrap at both ends', async () => {
  renderRail();
  const tabs = screen.getAllByRole('tab');
  tabs[0].focus();

  await pressKey('ArrowRight');
  expect(document.activeElement).toBe(tabs[1]);

  await pressKey('ArrowLeft');
  await pressKey('ArrowLeft');
  expect(document.activeElement).toBe(tabs[2]);
});

test('Home and End reach the ends of the rail', async () => {
  renderRail();
  const tabs = screen.getAllByRole('tab');
  tabs[0].focus();

  await pressKey('End');
  expect(document.activeElement).toBe(tabs[2]);

  await pressKey('Home');
  expect(document.activeElement).toBe(tabs[0]);
});

test('moving focus does not open a chart', async () => {
  const { onOpen } = renderRail();
  screen.getAllByRole('tab')[0].focus();

  await pressKey('ArrowRight');

  expect(onOpen).not.toHaveBeenCalled();
});

test('arrow keys stop on a chart that would not load, and pressing it opens nothing', async () => {
  const { onOpen } = renderRail({ failed: new Set(['pl.a']) });
  const tabs = screen.getAllByRole('tab');
  tabs[0].focus();

  await pressKey('ArrowRight');
  fireEvent.click(tabs[1]);

  expect(document.activeElement).toBe(tabs[1]);
  expect(onOpen).not.toHaveBeenCalled();
});

test('wrapping and End stop on a chart that would not load at the far end', async () => {
  renderRail({ failed: new Set(['pl.b']) });
  const tabs = screen.getAllByRole('tab');
  tabs[0].focus();

  await pressKey('ArrowLeft');
  expect(document.activeElement).toBe(tabs[2]);

  await pressKey('Home');
  await pressKey('End');
  expect(document.activeElement).toBe(tabs[2]);
});

test('the tab stop stays on the open chart after arrowing away from it', async () => {
  renderRail();
  const tabs = screen.getAllByRole('tab');
  tabs[0].focus();

  await pressKey('ArrowRight');

  expect(document.activeElement).toBe(tabs[1]);
  expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
});

test("announces each chart's position in the set", () => {
  renderRail();

  const tab = screen.getByRole('tab', { name: 'Second playlist' });
  expect(tab.getAttribute('aria-posinset')).toBe('3');
  expect(tab.getAttribute('aria-setsize')).toBe('3');
});

test('the chart being read is the one marked as waiting', () => {
  renderRail({ current: SONGS_CHART, pending: 'pl.a' });

  expect(screen.getByRole('tab', { name: 'First playlist' }).className).toContain(
    'chart-tab-waiting',
  );
  expect(screen.getByRole('tab', { name: SONGS_CHART_LABEL }).className).not.toContain(
    'chart-tab-waiting',
  );
});

test("each chart's tab names the list it controls", () => {
  renderRail({ current: SONGS_CHART });

  for (const tab of screen.getAllByRole('tab')) {
    expect(tab.getAttribute('aria-controls')).toBe(CHART_PANEL_ID);
  }
});
