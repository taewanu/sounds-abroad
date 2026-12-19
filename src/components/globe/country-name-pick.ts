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

// A hover can name a new country every frame, and the label search takes milliseconds
// on the largest outlines, so each country's anchor is searched once.
const ANCHORS = new WeakMap<CountryRings, Vector3>();

function labelAnchor(rings: CountryRings, country: CountryEntry): Vector3 {
  let anchor = ANCHORS.get(rings);
  if (!anchor) {
    const { lat, lon } = countryLabelPoint(rings, country);
    anchor = latLonToVec3(lat, lon);
    ANCHORS.set(rings, anchor);
  }
  return anchor;
}

interface NamedCountry {
  country: CountryEntry;
  anchor: Vector3;
}

export function namedEntry(
  code: string | null,
  byIsoRings: Map<number, CountryRings>,
): NamedCountry | null {
  const country = code !== null ? COUNTRY_BY_CODE.get(code) : undefined;
  const rings = country ? byIsoRings.get(country.isoNum) : undefined;
  return country && rings ? { country, anchor: labelAnchor(rings, country) } : null;
}

// A point on the unit globe faces the camera only while its dot product with the
// camera position exceeds 1; past that horizon the globe hides it.
export function facesCamera(point: Vector3, cameraPosition: Vector3): boolean {
  return point.dot(cameraPosition) > 1;
}

export interface ScreenBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// Projects an anchor where the lens draws its land, in canvas-local pixels.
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

// Hover and press both test the exposed land, even before its label has rendered.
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

export function labelPosition(
  anchor: Vector3,
  camera: Camera,
  size: { width: number; height: number },
  magnify: number,
  bounds: ScreenBounds,
  cursor: Point | 'centre' | null,
  label: { offsetWidth: number; offsetHeight: number },
): [number, number] | null {
  if (facesCamera(anchor, camera.position)) {
    const point = projectLabelPoint(anchor, camera, size, magnify);
    if (inScreenBounds(point, bounds)) return point;
  }
  // Outlying land can be visible even when the country's main label is not.
  if (cursor === 'centre') {
    const centre: [number, number] = [size.width / 2, size.height / 2];
    return inScreenBounds(centre, bounds) ? centre : null;
  }
  if (!cursor || !inScreenBounds([cursor.x, cursor.y], bounds)) return null;
  const halfWidth = label.offsetWidth / 2;
  const halfHeight = label.offsetHeight / 2;
  const gap = halfHeight + 12;
  const y = cursor.y - gap < bounds.top + halfHeight ? cursor.y + gap : cursor.y - gap;
  return [
    Math.max(bounds.left + halfWidth, Math.min(bounds.right - halfWidth, cursor.x)),
    Math.min(bounds.bottom - halfHeight, y),
  ];
}
