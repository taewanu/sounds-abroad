'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { CountryDrawerMap } from '@/components/country-drawer-map';
import { PillButton } from '@/components/ui/pill-button';
import * as Popover from '@/components/ui/popover';
import { SONGS_CHART } from '@/lib/chart-ref';
import { chartPath } from '@/lib/chart-url';
import { COUNTRIES, type Region } from '@/lib/countries';
import { countryByCode } from '@/lib/country-code';
import { globeChartStore, useGlobeChart } from '@/lib/globe-chart-store';
import { tourBridge } from '@/lib/tour-bridge';

const REGION_ORDER: readonly Region[] = ['Americas', 'Europe', 'Africa', 'Asia', 'Oceania'];

function searchableName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '');
}

const COUNTRIES_BY_REGION = REGION_ORDER.map((region) => ({
  region,
  countries: COUNTRIES.filter((country) => country.region === region)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((country) => ({ ...country, searchName: searchableName(country.name) })),
}));

function flagEmoji(code: string): string {
  const offset = 0x1f1e6 - 'a'.charCodeAt(0);
  return String.fromCodePoint(code.charCodeAt(0) + offset, code.charCodeAt(1) + offset);
}

type Browse = Region | 'all' | null;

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

  // An empty set is also the store's loading state. Keep navigation available
  // until the chart publishes its markets, and never remove the current one.
  const available = new Set(drawableCodes);
  const search = searchableName(query).trim();
  const words = search.split(/\s+/);
  const groups = COUNTRIES_BY_REGION.filter(
    ({ region }) => Boolean(search) || browse === 'all' || browse === region,
  )
    .map(({ region, countries }) => ({
      region,
      countries: countries.filter(
        (country) =>
          (available.size === 0 || country.code === currentCode || available.has(country.code)) &&
          (country.code === search || words.every((word) => country.searchName.includes(word))),
      ),
    }))
    .filter(({ countries }) => countries.length > 0);
  const results = groups.flatMap(({ countries }) => countries);
  const showResults = Boolean(search) || browse !== null;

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

              <div id={resultsId} className="mt-3 pb-1">
                <p
                  aria-live="polite"
                  className={
                    showResults && results.length > 0 ? 'sr-only' : 'px-1 py-1 text-small text-fg-2'
                  }
                >
                  {!showResults
                    ? 'Choose a region on the map, or look up a country.'
                    : results.length === 0
                      ? search
                        ? 'No matching countries'
                        : 'No charts in this region yet'
                      : results.length === 1
                        ? '1 country'
                        : `${results.length} countries`}
                </p>
                {groups.map(({ region, countries }) => (
                  <div
                    key={region}
                    role="group"
                    aria-label={region}
                    className="mt-3 first-of-type:mt-0"
                  >
                    <p
                      aria-hidden="true"
                      className="px-1 pb-1.5 text-micro font-medium tracking-wider text-aurora uppercase"
                    >
                      {region}
                    </p>
                    <ul className="divide-y divide-fg-1/10 rounded-xl bg-dusk">
                      {countries.map((country) => (
                        <li key={country.code}>
                          <button
                            type="button"
                            onClick={() => handleSelect(country.code, country.name)}
                            aria-current={country.code === currentCode ? 'true' : undefined}
                            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-small text-fg-2 focus-ring hover:bg-atmos hover:text-fg-1 aria-[current=true]:bg-aurora/10 aria-[current=true]:text-fg-1"
                          >
                            <span aria-hidden="true" className="text-base leading-none">
                              {flagEmoji(country.code)}
                            </span>
                            <span className="flex-1">{country.name}</span>
                            {country.code === currentCode && (
                              <span aria-hidden="true" className="text-aurora">
                                ✓
                              </span>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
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
