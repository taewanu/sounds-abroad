'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { CountryDrawerMap } from '@/components/country-drawer-map';
import { PillButton } from '@/components/ui/pill-button';
import * as Popover from '@/components/ui/popover';
import { SONGS_CHART } from '@/lib/chart-ref';
import { chartPath } from '@/lib/chart-url';
import { countryByCode } from '@/lib/country-code';
import { flagEmoji } from '@/lib/flag-emoji';
import { globeChartStore, useGlobeChart } from '@/lib/globe-chart-store';
import { tourBridge } from '@/lib/tour-bridge';

import { CountryDrawerResults } from './country-drawer-results';
import { type Browse, findDrawerCountries } from './country-drawer-search';

export function CountrySelector() {
  const currentCode = useGlobeChart((state) => state.selectedCountry);
  const current = currentCode ? countryByCode(currentCode) : null;
  const drawableCodes = useGlobeChart((state) => state.drawableCodes);
  const readMode = useGlobeChart((state) => state.readMode);
  const [open, setOpen] = useState(false);
  const [browse, setBrowse] = useState<Browse>(null);
  const [query, setQuery] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const returnFocusRef = useRef(true);
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsId = useId();

  const listOpen = open && !readMode;

  useEffect(() => {
    const { setCountryListOpen } = tourBridge.getState();
    setCountryListOpen(listOpen);
    return () => setCountryListOpen(false);
  }, [listOpen]);

  const data = findDrawerCountries(browse, query, drawableCodes, currentCode);
  const { search, results } = data;

  const reset = () => {
    setBrowse(null);
    setQuery('');
  };

  const dismiss = () => {
    returnFocusRef.current = true;
    setOpen(false);
    reset();
  };

  const handleSelect = (code: string, name: string) => {
    if (code !== currentCode) {
      // Preserve both the chart mode and the previous country as a Back entry.
      const { chartMode } = globeChartStore.getState();
      window.history.pushState(null, '', chartPath(code, SONGS_CHART, chartMode));
    }
    globeChartStore.getState().setSelectedCountry(code);
    setAnnouncement(`Now showing ${name}`);
    dismiss();
  };

  const handleBrowse = (next: Browse) => {
    setQuery('');
    setBrowse(next);
  };

  return (
    <Popover.Root
      modal={false}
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
        <Popover.Positioner
          positionMethod="fixed"
          style={{
            top: 'var(--country-drawer-top)',
            right: 'var(--country-drawer-right)',
            bottom: 'var(--country-drawer-bottom)',
            left: 'var(--country-drawer-left)',
            translate: 'none',
            transform: 'none',
            width: 'var(--country-drawer-width)',
          }}
          className="country-drawer-positioner z-[45]"
        >
          <Popover.Popup
            render={<nav aria-label="Countries" />}
            role={undefined}
            data-country-drawer-open={listOpen || undefined}
            initialFocus={false}
            finalFocus={() => returnFocusRef.current}
            className="country-drawer flex min-h-0 flex-col overflow-hidden rounded-t-2xl border border-fg-1/15 bg-night text-fg-1 transition-[translate,opacity] duration-(--dur-base) data-ending-style:translate-y-full data-starting-style:translate-y-full motion-reduce:transition-none md:h-full md:rounded-2xl md:data-ending-style:-translate-x-full md:data-ending-style:translate-y-0 md:data-starting-style:-translate-x-full md:data-starting-style:translate-y-0"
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
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-dusk text-body text-fg-2 focus-ring hover:text-fg-1"
              >
                <span aria-hidden="true">✕</span>
              </Popover.Close>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)]">
              <CountryDrawerMap
                region={search || browse === 'all' ? null : browse}
                onChoose={handleBrowse}
              />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div className="flex min-w-40 flex-1 items-center gap-1 rounded-xl border border-fg-1/15 bg-dusk px-2 focus-within:border-aurora">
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
                    onChange={(event) => setQuery(event.currentTarget.value)}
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
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        searchRef.current?.focus();
                      }}
                      aria-label="Clear country search"
                      className="min-h-9 shrink-0 rounded-md px-1.5 text-small text-fg-2 focus-ring hover:text-fg-1"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  aria-pressed={browse === 'all' && !search}
                  onClick={() => handleBrowse('all')}
                  className="min-h-11 shrink-0 rounded-xl border border-fg-1/15 px-2.5 text-small text-fg-2 focus-ring hover:text-fg-1 aria-pressed:border-aurora aria-pressed:text-aurora"
                >
                  All countries
                </button>
              </div>

              <CountryDrawerResults
                id={resultsId}
                currentCode={currentCode}
                data={data}
                onSelect={handleSelect}
              />
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>

      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </Popover.Root>
  );
}
