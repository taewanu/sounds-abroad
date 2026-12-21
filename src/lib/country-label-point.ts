import polylabel from 'polylabel';

import type { CountryRings } from './country-outlines';

export interface LatLon {
  lat: number;
  lon: number;
}

const PRECISION_DEG = 0.05;

/**
 * Returns the point of a country's largest landmass that lies farthest from every
 * border, so a name placed there sits on the land rather than at a coastal capital.
 * Rings are unwrapped around `near` and scaled by cos(latitude) so the search runs
 * on a local, roughly equal-distance plane instead of raw degrees.
 */
export function countryLabelPoint(
  rings: CountryRings,
  near: LatLon,
): LatLon & { clearanceDeg: number } {
  const xScale = Math.cos((near.lat * Math.PI) / 180);
  const plane = rings.map((ring) =>
    ring.map(([lon, lat]): [number, number] => [
      (lon - Math.round((lon - near.lon) / 360) * 360) * xScale,
      lat,
    ]),
  );
  const [outer, ...rest] = plane.sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
  // polylabel counts a point inside any ring it is given as land, so a smaller island
  // could win the search; only the largest ring and the rings it encloses go in.
  const landmass = [outer, ...rest.filter((ring) => isInsideRing(outer, ring[0]))];
  const pole = polylabel(landmass, precisionFor(outer));
  const [planeX, lat] = pole;
  const lon = planeX / xScale;
  return { lat, lon: lon - Math.round(lon / 360) * 360, clearanceDeg: pole.distance };
}

// Polylabel returns a bounding-box corner when the precision exceeds the shorter side.
function precisionFor(ring: [number, number][]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const shorterSide = Math.min(maxX - minX, maxY - minY);
  return shorterSide > 0 ? Math.min(PRECISION_DEG, shorterSide / 10) : PRECISION_DEG;
}

function ringArea(ring: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

function isInsideRing(ring: [number, number][], [x, y]: [number, number]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
