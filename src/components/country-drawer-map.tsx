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
  const marker = current ? countryPositions[current.code] : null;
  const highlighted = region ?? hovered;
  const regionEvents = (name: Region) => ({
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') setHovered(name);
    },
    onPointerLeave: () => setHovered(null),
    onClick: () => {
      setHovered(null);
      onChoose(name);
    },
  });
  return (
    <div
      role="group"
      aria-label="Regions on the world map"
      className="rounded-xl border border-fg-1/15 bg-void shadow-inner"
    >
      <div className="flex items-center justify-between pr-1 pl-3 text-small">
        <span>{region ? `${region} · Select again to clear` : 'Select a region to filter'}</span>
        <PillButton
          aria-label="Random country"
          onClick={onRandom}
          disabled={!randomAvailable}
          className="flex min-h-11 items-center gap-1.5 px-2 text-aurora hover:bg-aurora/10"
        >
          Random
        </PillButton>
      </div>
      <div className="relative">
        <svg
          aria-hidden="true"
          viewBox="0 0 720 324"
          className="block w-full stroke-void"
          fillRule="evenodd"
          strokeLinejoin="round"
        >
          {COUNTRIES_BY_REGION.map(({ region: name, countries }) => (
            <g key={name} className="cursor-pointer" {...regionEvents(name)}>
              <use
                href={`${mapAsset}#${name}`}
                className={
                  highlighted === name
                    ? 'fill-aurora/50'
                    : hovered === name
                      ? 'fill-fg-3'
                      : 'fill-fg-3/55'
                }
              />
              <g
                className={`transition-colors motion-reduce:transition-none ${highlighted && highlighted !== name ? 'fill-fg-3/55' : 'fill-aurora'}`}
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
            className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-void bg-sunrise ring-2 ring-sunrise/35"
          />
        )}
      </div>
      <div className="flex items-center justify-center gap-4 pb-2 text-micro text-fg-2">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm bg-aurora" />
          With charts
        </span>
        {current && marker && (
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-sunrise" />
            Current country
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-evenly gap-1 border-t border-fg-1/10 px-1 py-1">
        {COUNTRIES_BY_REGION.map(({ region: name }) => (
          <PillButton
            key={name}
            aria-pressed={name === region}
            {...regionEvents(name)}
            className={`min-h-11 min-w-11 px-1.5 text-micro font-medium aria-pressed:bg-aurora aria-pressed:text-void ${hovered === name ? 'bg-aurora/15 text-aurora' : 'bg-dusk text-fg-1'}`}
          >
            {name}
          </PillButton>
        ))}
      </div>
    </div>
  );
}
