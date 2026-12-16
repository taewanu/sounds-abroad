import type { Vector3 } from 'three';

import { COUNTRIES, type CountryEntry } from '@/lib/countries';
import { countryLabelPoint } from '@/lib/country-label-point';
import type { CountryRings } from '@/lib/country-outlines';
import { latLonToVec3 } from '@/lib/lat-lon-to-vec3';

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

// The globe names one country at a time: a hovered country takes the name over only while
// no landing holds it and the hovered label point faces the camera, since a hidden
// label point would blank the name.
export function namedCountry(
  hovered: NamedCountry | null,
  selected: NamedCountry | null,
  cameraPosition: Vector3,
  selectedHoldsName: boolean,
): NamedCountry | null {
  return hovered && !selectedHoldsName && facesCamera(hovered.anchor, cameraPosition)
    ? hovered
    : selected;
}

// A click selects only when the visible name belongs to the hovered country.
export function visibleCountryName(
  hovered: NamedCountry | null,
  selected: NamedCountry | null,
  cameraPosition: Vector3,
  selectedHoldsName: boolean,
  mounted: { hovered: boolean; selected: boolean },
) {
  const sameCountry = hovered?.country.code === selected?.country.code;
  const picked = namedCountry(
    sameCountry ? null : hovered,
    selected,
    cameraPosition,
    selectedHoldsName,
  );
  const shown = picked === hovered && !mounted.hovered ? selected : picked;
  const visible =
    shown &&
    (shown === selected ? mounted.selected : mounted.hovered) &&
    facesCamera(shown.anchor, cameraPosition)
      ? shown
      : null;
  return {
    visible,
    pointedCode:
      visible && visible.country.code === hovered?.country.code ? hovered.country.code : null,
  };
}
