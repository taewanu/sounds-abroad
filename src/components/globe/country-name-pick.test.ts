import { PerspectiveCamera, Vector3 } from 'three';
import { expect, test } from 'vitest';

import { COUNTRIES } from '@/lib/countries';
import { latLonToVec3 } from '@/lib/lat-lon-to-vec3';

import { cameraForViewport } from './camera-fit';
import {
  inScreenBounds,
  namedCountry,
  type NamedCountry,
  projectLabelPoint,
  visibleCountryName,
} from './country-name-pick';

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

test('pointedCountry points at the selected country under the cursor at rest', () => {
  const hoverOnSelected = { country: selectedCountry, anchor: selected.anchor };

  expect(pointedCountry(hoverOnSelected, selected, CAMERA, false)).toBe(selectedCountry.code);
});

test('pointedCountry suppresses the selected country while a landing holds the name, so stationary clicks step', () => {
  const hoverOnSelected = { country: selectedCountry, anchor: selected.anchor };

  expect(pointedCountry(hoverOnSelected, selected, CAMERA, true)).toBeNull();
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

test('a hovered country whose land sits above the chart sheet but whose label sits behind it steps instead of selecting', () => {
  const us = COUNTRIES.find((c) => c.code === 'us');
  const co = COUNTRIES.find((c) => c.code === 'co');
  if (!us || !co) throw new Error('Expected US and CO in COUNTRIES');

  const size = { width: 1440, height: 900 };
  const sheetTop = 538;
  const globeLift = (size.height - sheetTop) / 2;
  const bounds = { left: 0, top: globeLift, right: size.width, bottom: sheetTop + globeLift };

  const camera = new PerspectiveCamera(
    cameraForViewport(size.width / size.height).fov,
    size.width / size.height,
    0.1,
    100,
  );
  camera.position.copy(latLonToVec3(us.lat, us.lon)).multiplyScalar(3.5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  const inBounds = (anchor: Vector3) =>
    inScreenBounds(projectLabelPoint(anchor, camera, size, 1), bounds);

  const exposedLand = latLonToVec3(10, -74);
  const occludedLabel = latLonToVec3(co.lat, co.lon);
  expect(inBounds(exposedLand)).toBe(true);
  expect(inBounds(occludedLabel)).toBe(false);

  const usEntry = { country: us, anchor: latLonToVec3(us.lat, us.lon) };
  const coEntry = { country: co, anchor: occludedLabel };

  expect(visibleCountryName(coEntry, usEntry, camera.position, false, mounted, inBounds)).toEqual({
    visible: usEntry,
    pointedCode: null,
  });
});

test('inScreenBounds rejects labels when the sheet covers the full viewport', () => {
  expect(inScreenBounds([720, 450], { left: 0, top: 450, right: 1440, bottom: 450 })).toBe(false);
});
