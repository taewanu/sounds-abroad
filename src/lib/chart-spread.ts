import { EAGER_TRACK_COUNT, type ChartFile } from './chart-schema';
import { selectGem } from './select-gem';
import { trackKey } from './track-identity';

export function bakeSpread(countries: ChartFile['countries'], complete = true): void {
  if (!complete) {
    for (const country of Object.values(countries)) {
      for (const track of country.tracks) delete track.spread;
      if (country.localGem) delete country.localGem.spread;
    }
    return;
  }
  const countryCountByKey = new Map<string, number>();
  for (const country of Object.values(countries)) {
    const keysInCountry = new Set(country.tracks.map(trackKey));
    for (const key of keysInCountry) {
      countryCountByKey.set(key, (countryCountByKey.get(key) ?? 0) + 1);
    }
  }

  for (const country of Object.values(countries)) {
    for (const track of country.tracks) {
      track.spread = countryCountByKey.get(trackKey(track));
    }
  }
}

// Carried charts lack tail rows, so their saved gem competes with the current eager rows.
export function bakeGem(countries: ChartFile['countries'], carriedCodes: readonly string[]): void {
  const carried = new Set(carriedCodes);
  for (const [code, country] of Object.entries(countries)) {
    const earlier = carried.has(code) ? country.localGem : undefined;
    const gem = selectGem(earlier ? [...country.tracks, earlier] : country.tracks)?.gem;
    const baked = { ...country };
    delete baked.localGem;
    if (gem && gem.rank > EAGER_TRACK_COUNT) baked.localGem = { ...gem };
    countries[code] = baked;
  }
}
