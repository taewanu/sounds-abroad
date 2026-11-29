import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef, useState } from 'react';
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

function namedEntry(
  code: string | null,
  byIsoRings: Map<number, CountryRings>,
): NamedCountry | null {
  const country = code !== null ? COUNTRY_BY_CODE.get(code) : undefined;
  const rings = country ? byIsoRings.get(country.isoNum) : undefined;
  return country && rings ? { country, anchor: labelAnchor(rings, country) } : null;
}

// A point on the unit globe faces the camera only while its dot product with the
// camera position exceeds 1; past that horizon the globe hides it.
function facesCamera(point: Vector3, cameraPosition: Vector3): boolean {
  return point.dot(cameraPosition) > 1;
}

// The globe names one country at a time: a hovered country takes the name over only
// while its label point faces the camera, so a hidden hover never blanks the selected name,
// and never while a click-step holds the name on the country it stepped to.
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

interface CountryNameLabelProps {
  hoveredCode: string | null;
  selectedCode: string | null;
  selectedHoldsName: boolean;
  byIsoRings: Map<number, CountryRings>;
}

// Names a country on its land, away from its borders, rather than at the capital
// the globe centres on.
export function CountryNameLabel({
  hoveredCode,
  selectedCode,
  selectedHoldsName,
  byIsoRings,
}: CountryNameLabelProps) {
  const hovered = namedEntry(hoveredCode, byIsoRings);
  const selected = namedEntry(selectedCode, byIsoRings);
  // Which name shows depends on the camera, so each frame decides it for the next render.
  const [shownCode, setShownCode] = useState(selectedCode);
  const shown = namedEntry(shownCode, byIsoRings);
  const labelRef = useRef<HTMLDivElement>(null);

  useFrame(({ camera }) => {
    const nextCode =
      namedCountry(hovered, selected, camera.position, selectedHoldsName)?.country.code ?? null;
    if (nextCode !== shownCode) setShownCode(nextCode);
    const el = labelRef.current;
    if (!el || !shown) return;
    el.style.visibility = facesCamera(shown.anchor, camera.position) ? 'visible' : 'hidden';
  });

  if (!shown) return null;
  const { country, anchor } = shown;
  return (
    // drei applies its pointerEvents prop only in transform mode, so the wrapper
    // class keeps a press on the label falling through to the globe canvas.
    <Html ref={labelRef} position={anchor} wrapperClass="pointer-events-none">
      <span
        data-testid="country-name-label"
        className="absolute -translate-x-1/2 -translate-y-1/2 text-micro font-semibold tracking-[0.14em] whitespace-nowrap text-fg-1 uppercase select-none [text-shadow:0_0_2px_var(--color-void),0_0_6px_var(--color-void),0_0_12px_rgba(5,6,8,0.9)]"
      >
        {country.name}
      </span>
    </Html>
  );
}
