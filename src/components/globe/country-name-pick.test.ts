import { Vector3 } from 'three';
import { expect, test } from 'vitest';

import { COUNTRIES } from '@/lib/countries';

import { namedCountry, type NamedCountry, visibleCountryName } from './country-name-pick';

const CAMERA = new Vector3(0, 0, 3.5);
const [selectedCountry, hoveredCountry] = COUNTRIES;
const selected = { country: selectedCountry, anchor: new Vector3(0, 0, 1) };
const facingHover = { country: hoveredCountry, anchor: new Vector3(0, 0.6, 0.8) };
const hiddenHover = { country: hoveredCountry, anchor: new Vector3(0, 1, 0) };
const mounted = { hovered: true, selected: true };
const pointedCountry = (
  hovered: NamedCountry | null,
  selected: NamedCountry,
  camera: Vector3,
  held: boolean,
) => visibleCountryName(hovered, selected, camera, held, mounted).pointedCode;

test('namedCountry names a hovered country whose label point faces the camera', () => {
  expect(namedCountry(facingHover, selected, CAMERA, false)).toBe(facingHover);
});

test('namedCountry keeps the selected name on a facing hover while a click-step holds it', () => {
  expect(namedCountry(facingHover, selected, CAMERA, true)).toBe(selected);
});

test('namedCountry keeps the selected name when the hovered label point is past the horizon', () => {
  expect(namedCountry(hiddenHover, selected, CAMERA, false)).toBe(selected);
});

test('namedCountry gives the name back to the selected country when nothing is hovered', () => {
  expect(namedCountry(null, selected, CAMERA, false)).toBe(selected);
});

test('namedCountry names nothing when nothing is hovered or selected', () => {
  expect(namedCountry(null, null, CAMERA, false)).toBeNull();
});

test('pointedCountry points at a hovered country while the hover names it', () => {
  expect(pointedCountry(facingHover, selected, CAMERA, false)).toBe(hoveredCountry.code);
});

test('pointedCountry points at nothing while a landing holds the name, so a click steps', () => {
  expect(pointedCountry(facingHover, selected, CAMERA, true)).toBeNull();
});

test('pointedCountry points at nothing when the hovered label point is past the horizon', () => {
  expect(pointedCountry(hiddenHover, selected, CAMERA, false)).toBeNull();
});

test('pointedCountry points at the selected country under the cursor, even while it holds the name', () => {
  const hoverOnSelected = { country: selectedCountry, anchor: selected.anchor };

  expect(pointedCountry(hoverOnSelected, selected, CAMERA, true)).toBe(selectedCountry.code);
});

test('pointedCountry points at nothing when nothing is hovered', () => {
  expect(pointedCountry(null, selected, CAMERA, false)).toBeNull();
});

test('clicks step until the new hover label is mounted and visible', () => {
  expect(
    visibleCountryName(facingHover, selected, CAMERA, false, { ...mounted, hovered: false }),
  ).toEqual({ visible: selected, pointedCode: null });
  expect(visibleCountryName(facingHover, selected, CAMERA, false, mounted)).toEqual({
    visible: facingHover,
    pointedCode: hoveredCountry.code,
  });
});
