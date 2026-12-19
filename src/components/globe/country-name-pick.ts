import { type Camera, Vector3 } from 'three';

import { COUNTRIES, type CountryEntry } from '@/lib/countries';
import { countryLabelPoint } from '@/lib/country-label-point';
import type { CountryRings } from '@/lib/country-outlines';
import { latLonToVec3 } from '@/lib/lat-lon-to-vec3';

import { lensPoint } from './country-lens';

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

export interface NamedCountry {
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

// The globe names one country at a time: a hovered country takes the name over only while
// no landing holds it and the hovered label point is visible (facing the camera and inside
// the uncovered viewport), since a hidden label point would blank the name.
export function namedCountry(
  hovered: NamedCountry | null,
  selected: NamedCountry | null,
  cameraPosition: Vector3,
  selectedHoldsName: boolean,
  inBounds: (anchor: Vector3) => boolean = () => true,
): NamedCountry | null {
  return hovered &&
    !selectedHoldsName &&
    facesCamera(hovered.anchor, cameraPosition) &&
    inBounds(hovered.anchor)
    ? hovered
    : selected;
}

// A press can arrive before the next hover frame, so resolve its own hit against the labels.
export function visibleCountryName(
  hovered: NamedCountry | null,
  selected: NamedCountry | null,
  cameraPosition: Vector3,
  selectedHoldsName: boolean,
  mounted: { hovered: boolean; selected: boolean },
  inBounds: (anchor: Vector3) => boolean = () => true,
) {
  const sameCountry = hovered?.country.code === selected?.country.code;
  const picked = namedCountry(
    sameCountry ? null : hovered,
    selected,
    cameraPosition,
    selectedHoldsName,
    inBounds,
  );
  const shown = picked === hovered && !mounted.hovered ? selected : picked;
  const canShow = (entry: NamedCountry) =>
    (entry === selected ? mounted.selected : mounted.hovered) &&
    facesCamera(entry.anchor, cameraPosition) &&
    inBounds(entry.anchor);
  const visible = shown && canShow(shown) ? shown : null;
  return {
    visible,
    targetAt: (code: string | null) => {
      if (!code || selectedHoldsName) return null;
      // The selected tag can still be hidden by a hover that the pointer just left.
      if (selected && code === selected.country.code) return canShow(selected) ? code : null;
      return visible?.country.code === code ? code : null;
    },
  };
}
