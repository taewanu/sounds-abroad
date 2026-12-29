import { COUNTRIES } from './countries';
import type { LatLon } from './country-label-point';
import { type CountryRings, isInsideRing, unwrapLongitudes } from './country-outlines';

interface IndexedRing {
  points: [number, number][];
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  midLon: number;
}

export interface IndexedCountry {
  code: string;
  rings: IndexedRing[];
}

/**
 * Prepares the charted countries' rings for repeated point tests: each ring is
 * unwrapped so one crossing the antimeridian runs past ±180 instead of jumping,
 * and carries its bounding box so most rings are rejected without a ray cast.
 */
export function indexCountryRings(byIsoRings: Map<number, CountryRings>): IndexedCountry[] {
  return COUNTRIES.flatMap((country) => {
    const rings = byIsoRings.get(country.isoNum);
    if (!rings) return [];
    return [
      {
        code: country.code,
        rings: rings.map((ring) => {
          const points = unwrapLongitudes(ring);
          let minLon = Infinity;
          let maxLon = -Infinity;
          let minLat = Infinity;
          let maxLat = -Infinity;
          for (const [lon, lat] of points) {
            minLon = Math.min(minLon, lon);
            maxLon = Math.max(maxLon, lon);
            minLat = Math.min(minLat, lat);
            maxLat = Math.max(maxLat, lat);
          }
          return { points, minLon, maxLon, minLat, maxLat, midLon: (minLon + maxLon) / 2 };
        }),
      },
    ];
  });
}

/**
 * Returns the code of the country whose outline contains the point, or null over
 * ocean or uncharted land. Rings are tested even-odd, so a point in a hole is outside.
 */
export function countryAt(index: readonly IndexedCountry[], { lat, lon }: LatLon): string | null {
  for (const { code, rings } of index) {
    let inside = false;
    for (const ring of rings) {
      if (lat < ring.minLat || lat > ring.maxLat) continue;
      // Shifting by whole turns moves the point into the ring's unwrapped frame.
      const x = lon - Math.round((lon - ring.midLon) / 360) * 360;
      if (x < ring.minLon || x > ring.maxLon) continue;
      if (isInsideRing(ring.points, x, lat)) inside = !inside;
    }
    if (inside) return code;
  }
  return null;
}
