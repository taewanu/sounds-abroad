import type { Region } from '@/lib/countries';
import positions from '@/lib/country-picker-positions.json';

const POINTS: ReadonlyArray<{ region: Region; left: string; top: string }> = [
  { region: 'Americas', left: '23%', top: '46%' },
  { region: 'Europe', left: '51%', top: '20%' },
  { region: 'Africa', left: '53%', top: '56%' },
  { region: 'Asia', left: '75%', top: '30%' },
  { region: 'Oceania', left: '84%', top: '77%' },
];

interface CountryDrawerMapProps {
  region: Region | null;
  current: { code: string; name: string } | null;
  onChoose: (region: Region) => void;
  onRandom: () => void;
  randomAvailable: boolean;
}

const countryPositions: Record<string, number[]> = positions;

export function CountryDrawerMap({
  region,
  current,
  onChoose,
  onRandom,
  randomAvailable,
}: CountryDrawerMapProps) {
  const marker = current ? countryPositions[current.code] : null;
  return (
    <div
      role="group"
      aria-label="Regions on the world map"
      className="relative aspect-[720/324] min-h-[160px] w-full rounded-xl border border-fg-1/15 bg-void shadow-inner"
    >
      <div className="pointer-events-none absolute inset-x-0 top-1/2 aspect-[720/324] -translate-y-1/2 bg-[url(/data/country-picker-world.svg)] bg-contain bg-center bg-no-repeat">
        {current && marker && (
          <span
            role="img"
            aria-label={`Current country on map: ${current.name}`}
            style={{ left: `${marker[0]}%`, top: `${marker[1]}%` }}
            className="absolute z-10 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-void bg-sunrise ring-2 ring-sunrise/35"
          />
        )}
      </div>
      {POINTS.map((point) => (
        <button
          key={point.region}
          type="button"
          aria-pressed={point.region === region}
          onClick={() => onChoose(point.region)}
          style={{ left: point.left, top: point.top }}
          className="absolute flex min-h-11 -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border border-fg-1/20 bg-night px-2.5 text-micro font-medium text-fg-1 focus-ring hover:border-aurora aria-pressed:border-aurora aria-pressed:bg-aurora aria-pressed:text-void"
        >
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-aurora in-aria-pressed:bg-void"
          />
          {point.region}
        </button>
      ))}
      <button
        type="button"
        aria-label="Random country"
        onClick={onRandom}
        disabled={!randomAvailable}
        className="absolute bottom-2 left-2 flex min-h-11 items-center gap-1.5 rounded-full border border-fg-1/20 bg-night px-2.5 text-micro font-medium text-fg-1 focus-ring hover:border-aurora disabled:opacity-40"
      >
        <span aria-hidden="true" className="text-base leading-none text-aurora">
          ⤨
        </span>
        Random
      </button>
    </div>
  );
}
