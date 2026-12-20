import { type Camera, Vector3 } from 'three';

import { COUNTRIES, type CountryEntry } from '@/lib/countries';
import type { IndexedCountry } from '@/lib/country-at-point';
import { countryLabelPoint } from '@/lib/country-label-point';
import type { CountryRings } from '@/lib/country-outlines';
import { latLonToVec3 } from '@/lib/lat-lon-to-vec3';

import { lensPoint } from './country-lens';
import { pickHoverCountry } from './spin-select';
import type { Point } from './tap-detect';

const lensedAt = new Vector3();
const lensAxis = new Vector3();

const COUNTRY_BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));

const COMPACT_CLEARANCE_DEG = 0.5;

interface NamedCountry {
  country: CountryEntry;
  anchor: Vector3;
  compact: boolean;
}

const entries = new WeakMap<CountryRings, NamedCountry>();

export function namedEntry(
  code: string | null,
  byIsoRings: Map<number, CountryRings>,
): NamedCountry | null {
  const country = code !== null ? COUNTRY_BY_CODE.get(code) : undefined;
  const rings = country ? byIsoRings.get(country.isoNum) : undefined;
  if (!country || !rings) return null;
  let entry = entries.get(rings);
  if (!entry) {
    const { lat, lon, clearanceDeg } = countryLabelPoint(rings, country);
    entry = {
      country,
      anchor: latLonToVec3(lat, lon),
      compact: clearanceDeg < COMPACT_CLEARANCE_DEG,
    };
    entries.set(rings, entry);
  }
  return entry;
}

// On a unit sphere the horizon lies at a dot product of one with the camera position.
export function facesCamera(point: Vector3, cameraPosition: Vector3): boolean {
  return point.dot(cameraPosition) > 1;
}

export interface ScreenBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function projectLabelPoint(
  anchor: Vector3,
  camera: Camera,
  size: { width: number; height: number },
  magnify: number,
): [number, number] {
  lensAxis.copy(camera.position).normalize();
  lensPoint(lensedAt, anchor, lensAxis, magnify).project(camera);
  return [((lensedAt.x + 1) / 2) * size.width, ((1 - lensedAt.y) / 2) * size.height];
}

export function inScreenBounds([x, y]: readonly [number, number], bounds: ScreenBounds): boolean {
  return (
    bounds.right > bounds.left &&
    bounds.bottom > bounds.top &&
    x >= bounds.left &&
    x <= bounds.right &&
    y >= bounds.top &&
    y <= bounds.bottom
  );
}

export function pickVisibleCountry(
  camera: Camera,
  size: { width: number; height: number },
  index: readonly IndexedCountry[],
  magnify: number,
  bounds: ScreenBounds,
  x: number,
  y: number,
) {
  if (!inScreenBounds([x, y], bounds)) return null;
  return pickHoverCountry(camera, size.width, size.height, x, y, index, magnify);
}

type ScreenPoint = [number, number];
type LabelSize = { offsetWidth: number; offsetHeight: number };

export function labelPosition(
  { anchor, compact }: Pick<NamedCountry, 'anchor' | 'compact'>,
  camera: Camera,
  size: { width: number; height: number },
  magnify: number,
  bounds: ScreenBounds,
  cursor: Point | 'centre' | null,
  label: LabelSize,
): { name: ScreenPoint; marker?: ScreenPoint } | null {
  if (facesCamera(anchor, camera.position)) {
    const point = projectLabelPoint(anchor, camera, size, magnify);
    if (inScreenBounds(point, bounds)) {
      return compact ? { marker: point, name: offsetName(point, bounds, label) } : { name: point };
    }
  }
  // Outlying land can be visible even when the country's main label is not.
  if (cursor === 'centre') {
    const centre: [number, number] = [size.width / 2, size.height / 2];
    return inScreenBounds(centre, bounds) ? { name: centre } : null;
  }
  if (!cursor || !inScreenBounds([cursor.x, cursor.y], bounds)) return null;
  return { name: offsetName([cursor.x, cursor.y], bounds, label) };
}

function offsetName([x, y]: ScreenPoint, bounds: ScreenBounds, label: LabelSize): ScreenPoint {
  const halfWidth = label.offsetWidth / 2;
  const halfHeight = label.offsetHeight / 2;
  const gap = halfHeight + 12;
  const nameY = y - gap < bounds.top + halfHeight ? y + gap : y - gap;
  return [
    Math.max(bounds.left + halfWidth, Math.min(bounds.right - halfWidth, x)),
    Math.min(bounds.bottom - halfHeight, nameY),
  ];
}
