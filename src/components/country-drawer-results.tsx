import { RowButton } from '@/components/ui/row-button';
import { flagEmoji } from '@/lib/flag-emoji';

import type { findDrawerCountries } from './country-drawer-search';

interface CountryDrawerResultsProps {
  id: string;
  currentCode: string | null;
  data: ReturnType<typeof findDrawerCountries>;
  onSelect: (code: string, name: string) => void;
  onPreview: (code: string | null) => void;
}

export function CountryDrawerResults({
  id,
  currentCode,
  data,
  onSelect,
  onPreview,
}: CountryDrawerResultsProps) {
  const { search, groups, results } = data;
  return (
    <div id={id} className="pb-1">
      <p
        aria-live="polite"
        className={results.length > 0 ? 'sr-only' : 'px-1 py-1 text-small text-fg-2'}
      >
        {results.length === 0
          ? search
            ? 'No matching countries'
            : 'No charts in this region yet'
          : results.length === 1
            ? '1 country'
            : `${results.length} countries`}
      </p>
      {groups.map(({ region, countries }) => (
        <div key={region} role="group" aria-label={region} className="mt-3 first-of-type:mt-0">
          <p
            aria-hidden="true"
            className="px-1 pb-1.5 text-micro font-medium tracking-wider text-aurora uppercase"
          >
            {region}
          </p>
          <ul className="divide-y divide-fg-1/10 rounded-xl bg-dusk">
            {countries.map((country) => (
              <li key={country.code}>
                <RowButton
                  onClick={() => onSelect(country.code, country.name)}
                  onPointerEnter={(event) => {
                    if (
                      (event.pointerType === 'mouse' || event.pointerType === 'pen') &&
                      event.buttons === 0 &&
                      window.matchMedia('(any-hover: hover)').matches
                    ) {
                      onPreview(country.code);
                    }
                  }}
                  onPointerLeave={() => onPreview(null)}
                  aria-current={country.code === currentCode ? 'true' : undefined}
                  className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-small text-fg-2 hover:bg-atmos hover:text-fg-1 aria-[current=true]:bg-aurora/10 aria-[current=true]:text-fg-1"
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
                </RowButton>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
