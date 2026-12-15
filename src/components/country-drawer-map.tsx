import type { Region } from '@/lib/countries';

const POINTS: ReadonlyArray<{ region: Region; left: string; top: string }> = [
  { region: 'Americas', left: '23%', top: '48%' },
  { region: 'Europe', left: '51%', top: '24%' },
  { region: 'Africa', left: '53%', top: '61%' },
  { region: 'Asia', left: '76%', top: '34%' },
  { region: 'Oceania', left: '85%', top: '78%' },
];

interface CountryDrawerMapProps {
  region: Region | null;
  onChoose: (region: Region) => void;
}

export function CountryDrawerMap({ region, onChoose }: CountryDrawerMapProps) {
  return (
    <div
      role="group"
      aria-label="Regions on the world map"
      className="relative aspect-[720/292] min-h-[132px] rounded-xl bg-dusk ring-1 ring-fg-1/10"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-fg-3 opacity-50 [mask:url(/data/country-picker-world.svg)_center/contain_no-repeat]"
      />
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
    </div>
  );
}
