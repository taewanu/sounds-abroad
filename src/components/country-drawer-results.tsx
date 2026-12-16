import type { findDrawerCountries } from './country-drawer-search';

export function flagEmoji(code: string): string {
  const offset = 0x1f1e6 - 'a'.charCodeAt(0);
  return String.fromCodePoint(code.charCodeAt(0) + offset, code.charCodeAt(1) + offset);
}

interface CountryDrawerResultsProps {
  id: string;
  currentCode: string | null;
  data: ReturnType<typeof findDrawerCountries>;
  onSelect: (code: string, name: string) => void;
}

export function CountryDrawerResults({
  id,
  currentCode,
  data,
  onSelect,
}: CountryDrawerResultsProps) {
  const { search, groups, results, showResults } = data;
  return (
    <div id={id} className="mt-3 pb-1">
      <p
        aria-live="polite"
        className={showResults && results.length > 0 ? 'sr-only' : 'px-1 py-1 text-small text-fg-2'}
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
                <button
                  type="button"
                  onClick={() => onSelect(country.code, country.name)}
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
  );
}
