import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type { Group, Vector3 } from 'three';

import { COUNTRIES, type CountryEntry } from '@/lib/countries';
import { countryLabelPoint } from '@/lib/country-label-point';
import type { CountryRings } from '@/lib/country-outlines';
import { latLonToVec3 } from '@/lib/lat-lon-to-vec3';

import { lensPoint, lensUniforms } from './country-lens';

const COUNTRY_BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));

// A drag can name a new country every few frames, and the label search takes milliseconds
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

interface CountryNameLabelProps {
  code: string | null;
  byIsoRings: Map<number, CountryRings>;
}

// Names a country on its land, away from its borders, rather than at
// the capital the globe centres on.
export function CountryNameLabel({ code, byIsoRings }: CountryNameLabelProps) {
  const country = code !== null ? COUNTRY_BY_CODE.get(code) : undefined;
  const rings = country ? byIsoRings.get(country.isoNum) : undefined;
  const anchor = country && rings ? labelAnchor(rings, country) : null;
  const labelRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<Group>(null);

  // A point on the unit globe faces the camera only while its dot product with
  // the camera position exceeds 1; past that horizon the globe hides it.
  useFrame(({ camera }) => {
    const el = labelRef.current;
    const group = groupRef.current;
    if (!el || !group || !anchor) return;
    // Follow the lens, so the name stays on the land the shader magnified.
    const { uLensAxis, uLensMagnify } = lensUniforms;
    lensPoint(group.position, anchor, uLensAxis.value, uLensMagnify.value);
    el.style.visibility = anchor.dot(camera.position) > 1 ? 'visible' : 'hidden';
  });

  if (!country || !anchor) return null;
  return (
    <group ref={groupRef} position={anchor}>
      {/* drei applies its pointerEvents prop only in transform mode, so the wrapper
          class keeps a press on the label falling through to the globe canvas. */}
      <Html ref={labelRef} wrapperClass="pointer-events-none">
        <span
          data-testid="country-name-label"
          className="absolute -translate-x-1/2 -translate-y-1/2 text-micro font-semibold tracking-[0.14em] whitespace-nowrap text-fg-1 uppercase select-none [text-shadow:0_0_2px_var(--color-void),0_0_6px_var(--color-void),0_0_12px_rgba(5,6,8,0.9)]"
        >
          {country.name}
        </span>
      </Html>
    </group>
  );
}
