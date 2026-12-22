'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { CountryDrawerMap } from '@/components/country-drawer-map';
import { IconButton } from '@/components/ui/icon-button';
import { PillButton } from '@/components/ui/pill-button';
import * as Popover from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SONGS_CHART } from '@/lib/chart-ref';
import { chartPath } from '@/lib/chart-url';
import type { Region } from '@/lib/countries';
import { countryByCode } from '@/lib/country-code';
import { addVisited, pickShuffleCountry } from '@/lib/fairness-draw';
import { flagEmoji } from '@/lib/flag-emoji';
import { globeChartStore, useGlobeChart } from '@/lib/globe-chart-store';
import { tourBridge } from '@/lib/tour-bridge';

import { CountryDrawerResults } from './country-drawer-results';
import { findDrawerCountries } from './country-drawer-search';
import { prefersReducedMotion } from './use-prefers-reduced-motion';

export function CountrySelector() {
  const currentCode = useGlobeChart((state) => state.selectedCountry);
  const current = currentCode ? (countryByCode(currentCode) ?? null) : null;
  const pickerCharts = useGlobeChart((state) => state.pickerCharts);
  const readMode = useGlobeChart((state) => state.readMode);
  const [open, setOpen] = useState(false);
  const [regionFilter, setRegionFilter] = useState<Region | null>(null);
  const [query, setQuery] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const returnFocusRef = useRef(true);
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsId = useId();

  const listOpen = open && !readMode;

  useEffect(() => {
    const { setCountryListOpen } = tourBridge.getState();
    setCountryListOpen(listOpen);
    return () => {
      setCountryListOpen(false);
      globeChartStore.getState().setPreviewCountry(null);
    };
  }, [listOpen]);

  const data = findDrawerCountries(regionFilter, query, pickerCharts, currentCode);
  const { search, results } = data;
  const randomCodes = pickerCharts ? [...pickerCharts.keys()] : [];
  const randomAvailable = randomCodes.some((code) => code !== currentCode);

  const handlePreview = (code: string | null) => {
    if (
      code &&
      (!listOpen || prefersReducedMotion() || tourBridge.getState().globeStatus !== 'ready')
    ) {
      return;
    }
    globeChartStore.getState().setPreviewCountry(code);
  };

  const updateQuery = (next: string) => {
    handlePreview(null);
    setQuery(next);
  };

  const reset = () => {
    setRegionFilter(null);
    updateQuery('');
  };

  const dismiss = () => {
    returnFocusRef.current = true;
    setOpen(false);
    reset();
  };

  const handleSelect = (code: string, name: string, source: 'pick' | 'random' = 'pick') => {
    if (code !== currentCode) {
      const { chartMode, visited, setVisited } = globeChartStore.getState();
      const url = chartPath(code, pickerCharts?.get(code) ?? SONGS_CHART, chartMode);
      if (source === 'random') window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
      if (tourBridge.getState().globeStatus !== 'ready') {
        setVisited(addVisited(visited, code));
      }
    }
    globeChartStore.getState().setSelectedCountry(code);
    setAnnouncement(`Now showing ${name}`);
    dismiss();
  };

  const handleBrowse = (next: Region | null) => {
    handlePreview(null);
    setRegionFilter((previous) => (previous === next ? null : next));
  };

  const handleRandom = () => {
    if (!randomAvailable) return;
    const { visited } = globeChartStore.getState();
    const country = countryByCode(
      pickShuffleCountry(visited, currentCode ? [currentCode] : [], randomCodes),
    );
    if (country) handleSelect(country.code, country.name, 'random');
  };

  return (
    <Popover.Root
      modal="trap-focus"
      open={listOpen}
      onOpenChange={(next, { reason }) => {
        returnFocusRef.current = reason !== 'outside-press';
        setOpen(next);
        if (!next) {
          reset();
        }
      }}
    >
      <div
        inert={readMode}
        data-testid="country-toggle-region"
        style={{
          transform: 'translateY(calc(var(--sheet-cover, 0) * var(--badge-recede-rise, -64px)))',
          opacity: 'calc(1 - var(--sheet-cover, 0))',
        }}
        className={`fixed top-[max(env(safe-area-inset-top),16px)] left-4 z-40 ${
          readMode ? 'pointer-events-none' : ''
        }`}
      >
        <Popover.Trigger
          data-snow-ledge="country"
          aria-haspopup={undefined}
          aria-label={
            current ? `Choose a country, currently showing ${current.name}` : 'Choose a country'
          }
          render={
            <PillButton className="flex max-w-[60vw] items-center gap-2 border border-aurora/70 bg-void/85 px-3.5 py-2.5 text-small font-medium text-fg-1 backdrop-blur-md" />
          }
        >
          <span aria-hidden="true" className="text-base leading-none">
            {current ? flagEmoji(current.code) : '🌐'}
          </span>
          <span className="min-w-0 truncate">{current ? current.name : 'Countries'}</span>
          <span aria-hidden="true" className="text-fg-3">
            ▾
          </span>
        </Popover.Trigger>
      </div>

      <Popover.Portal>
        <Popover.Backdrop data-testid="country-scrim" className="fixed inset-0 z-10" />
        <Popover.Positioner
          positionMethod="fixed"
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={16}
          collisionAvoidance={{ side: 'none', align: 'none' }}
          className="z-[45] w-[calc(100vw-2rem)] md:w-[min(27rem,44vw)]"
        >
          <Popover.Popup
            data-snow-ledge="map"
            render={<nav aria-label="Countries" />}
            role={undefined}
            finalFocus={() => returnFocusRef.current}
            className="country-panel flex min-h-0 flex-col overflow-hidden rounded-2xl border border-fg-1/15 bg-night text-fg-1 shadow-sheet transition-[translate,opacity] duration-(--dur-base) data-ending-style:-translate-y-1 data-ending-style:opacity-0 data-starting-style:-translate-y-1 data-starting-style:opacity-0 motion-reduce:transition-none"
          >
            <div className="flex flex-none items-center justify-between gap-3 border-b border-fg-1/10 px-4 py-3">
              <div>
                <p className="text-micro font-medium tracking-wider text-aurora uppercase">
                  World charts
                </p>
                <h2 className="font-display text-h2 leading-tight">Explore by country</h2>
              </div>
              <Popover.Close
                aria-label="Close country list"
                render={
                  <IconButton size="2xl" className="bg-dusk text-body text-fg-2 hover:text-fg-1" />
                }
              >
                <span aria-hidden="true">✕</span>
              </Popover.Close>
            </div>

            <ScrollArea label="Map and country list" className="scroll-pt-20">
              <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)]">
                <CountryDrawerMap
                  region={regionFilter}
                  pickerCharts={pickerCharts}
                  current={current}
                  onChoose={handleBrowse}
                  onRandom={handleRandom}
                  randomAvailable={randomAvailable}
                />
                <div className="top-0 z-10 flex items-center gap-2 bg-night py-3 [@media(min-height:32rem)]:sticky">
                  <div className="flex min-w-0 flex-1 items-center gap-1 rounded-xl border border-fg-1/15 bg-dusk px-2 focus-within:border-aurora">
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 20 20"
                      className="h-4 w-4 shrink-0 fill-none stroke-fg-3"
                      strokeWidth={1.5}
                      strokeLinecap="round"
                    >
                      <circle cx={8.5} cy={8.5} r={4.5} />
                      <path d="m12 12 4 4" />
                    </svg>
                    <input
                      ref={searchRef}
                      type="text"
                      role="searchbox"
                      inputMode="search"
                      enterKeyHint="search"
                      autoComplete="off"
                      aria-label="Search countries"
                      aria-controls={resultsId}
                      placeholder="Find a country"
                      value={query}
                      onChange={(event) => updateQuery(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Enter' &&
                          !event.nativeEvent.isComposing &&
                          search &&
                          results.length === 1
                        ) {
                          event.preventDefault();
                          const [country] = results;
                          handleSelect(country.code, country.name);
                        }
                      }}
                      className="min-h-11 min-w-0 flex-1 bg-transparent px-1 text-base text-fg-1 outline-none placeholder:text-fg-3"
                    />
                    {query && (
                      <PillButton
                        onClick={() => {
                          updateQuery('');
                          searchRef.current?.focus();
                        }}
                        aria-label="Clear country search"
                        className="min-h-9 shrink-0 px-1.5 text-small text-fg-2 hover:text-fg-1"
                      >
                        Clear
                      </PillButton>
                    )}
                  </div>
                  <PillButton
                    aria-pressed={!regionFilter && !search}
                    onClick={() => {
                      handleBrowse(null);
                      updateQuery('');
                    }}
                    className="min-h-11 shrink-0 border border-fg-1/15 px-2.5 text-small text-fg-2 hover:text-fg-1 aria-pressed:border-aurora aria-pressed:text-aurora"
                  >
                    All countries
                  </PillButton>
                </div>

                <CountryDrawerResults
                  id={resultsId}
                  currentCode={currentCode}
                  data={data}
                  onSelect={handleSelect}
                  onPreview={handlePreview}
                />
              </div>
            </ScrollArea>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>

      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </Popover.Root>
  );
}
