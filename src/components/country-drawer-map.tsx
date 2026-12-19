import { useState, type PointerEvent } from 'react';

import { PillButton } from '@/components/ui/pill-button';
import type { ChartRef } from '@/lib/chart-ref';
import type { Region } from '@/lib/countries';
import positions from '@/lib/country-picker-positions.json';

import { COUNTRIES_BY_REGION } from './country-drawer-search';

interface CountryDrawerMapProps {
  region: Region | null;
  pickerCharts: ReadonlyMap<string, ChartRef> | null;
  current: { code: string; name: string } | null;
  onChoose: (region: Region) => void;
  onRandom: () => void;
  randomAvailable: boolean;
}

const countryPositions: Record<string, number[]> = positions;
const mapAsset = '/data/country-picker-world.svg';

export function CountryDrawerMap({
  region,
  pickerCharts,
  current,
  onChoose,
  onRandom,
  randomAvailable,
}: CountryDrawerMapProps) {
  const [hovered, setHovered] = useState<Region | null>(null);
  const [focused, setFocused] = useState<Region | null>(null);
  const marker = current ? countryPositions[current.code] : null;
  const preview = hovered ?? focused;
  const highlighted = region ?? preview;
  const landFill = (name: Region) => {
    if (highlighted === name) return 'fill-aurora/50';
    return preview === name ? 'fill-aurora-dim/35' : 'fill-orbit';
  };
  const regionEvents = (name: Region) => ({
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') setHovered(name);
    },
    onPointerLeave: () => setHovered(null),
    onClick: () => {
      setHovered(null);
      setFocused(null);
      onChoose(name);
    },
  });
  return (
    <div
      role="group"
      aria-label="Regions on the world map"
      className="rounded-lg border border-fg-1/15 bg-void"
    >
      <div className="flex items-center justify-between gap-2 rounded-t-lg border-b border-fg-1/10 bg-night py-1 pr-1.5 pl-3">
        <div className="leading-tight">
          <p className={`text-small font-medium ${region ? 'text-aurora' : 'text-fg-1'}`}>
            {region ?? preview ?? 'Regions'}
          </p>
          <p className="text-micro text-fg-2">
            {region ? 'Select again to clear' : 'Select a region to filter'}
          </p>
        </div>
        <PillButton
          aria-label="Random country"
          onClick={onRandom}
          disabled={!randomAvailable}
          className="min-h-[44px] shrink-0 border-y-[7px] border-transparent bg-aurora/10 bg-clip-padding px-3 text-micro font-medium text-aurora hover:bg-aurora/20"
        >
          Random
        </PillButton>
      </div>
      <div className="relative mt-1 bg-radial from-glow-cool/10 to-transparent">
        <svg
          aria-hidden="true"
          viewBox="0 0 720 324"
          className="block w-full stroke-void"
          fillRule="evenodd"
          strokeLinejoin="round"
        >
          <use
            href={`${mapAsset}#graticule`}
            className="pointer-events-none fill-none stroke-(--globe-line)"
          />
          {COUNTRIES_BY_REGION.map(({ region: name, countries }) => (
            <g key={name} className="cursor-pointer" {...regionEvents(name)}>
              <use
                href={`${mapAsset}#${name}`}
                className={`transition-colors motion-reduce:transition-none ${landFill(name)}`}
              />
              <g
                className={`transition-colors motion-reduce:transition-none ${highlighted && highlighted !== name ? 'fill-aurora-dim/35' : 'fill-aurora'}`}
              >
                {countries.map(
                  ({ code }) =>
                    pickerCharts?.has(code) && <use key={code} href={`${mapAsset}#${code}`} />,
                )}
              </g>
            </g>
          ))}
        </svg>
        {current && marker && (
          <span
            role="img"
            aria-label={`Current country on map: ${current.name}`}
            style={{ left: `${marker[0]}%`, top: `${marker[1]}%` }}
            className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-void bg-sunrise shadow-glow-accent ring-2 ring-sunrise/40"
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-4 py-2 text-micro text-fg-2">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-xs bg-aurora" />
          With charts
        </span>
        {current && marker && (
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-sunrise ring-2 ring-sunrise/35" />
            Current country
          </span>
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-0.5 rounded-b-lg border-t border-fg-1/10 bg-night px-1 py-0.5">
        {COUNTRIES_BY_REGION.map(({ region: name }) => (
          <PillButton
            key={name}
            aria-pressed={name === region}
            {...regionEvents(name)}
            onFocus={() => setFocused(name)}
            onBlur={() => setFocused(null)}
            className={`min-h-[44px] min-w-[44px] grow border-y-[6px] border-transparent bg-clip-padding px-0.5 text-micro font-medium tracking-tight aria-pressed:bg-aurora aria-pressed:text-void ${preview === name ? 'bg-aurora/15 text-aurora' : 'bg-atmos text-fg-2'}`}
          >
            {name}
          </PillButton>
        ))}
      </div>
    </div>
  );
}
