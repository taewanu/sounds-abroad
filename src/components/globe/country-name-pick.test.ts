import { PerspectiveCamera, Vector3 } from 'three';
import { expect, test } from 'vitest';

import { byIsoRings } from './country-index.fixture';
import { inScreenBounds, labelPosition, namedEntry, projectLabelPoint } from './country-name-pick';

const camera = new PerspectiveCamera(45, 1, 0.1, 100);
camera.position.set(0, 0, 3.5);
camera.updateMatrixWorld();
const size = { width: 600, height: 600 };
const bounds = { left: 0, top: 50, right: 600, bottom: 400 };
const label = { offsetWidth: 100, offsetHeight: 16 };
const facing = new Vector3(0, 0, 1);
const hidden = new Vector3(0, 1, 0);
const covered = new Vector3(0, -0.6, 0.8);

test('a visible label stays on its magnified land as the pointer moves', () => {
  const anchor = new Vector3(0.2, 0, Math.sqrt(0.96));
  expect(
    labelPosition(
      { anchor, needsMarker: false },
      camera,
      size,
      1.2,
      bounds,
      { x: 370, y: 314 },
      label,
    ),
  ).toEqual({ name: projectLabelPoint(anchor, camera, size, 1.2) });
});

test('a centred country keeps its full name visible when zoom moves the anchor to the edge', () => {
  const view = camera.clone();
  const anchor = new Vector3(0.36, 0, Math.sqrt(1 - 0.36 ** 2));
  const entry = { anchor, needsMarker: false };
  const edge = { ...bounds, right: 460 };
  const place = () => labelPosition(entry, view, size, 1, edge, 'centre', label);
  expect(place()).toEqual({ name: projectLabelPoint(anchor, view, size, 1) });
  view.zoom = 1.35;
  view.updateProjectionMatrix();
  expect(place()).toEqual({ name: [300, 300] });
});

test('a selected name without a hover stays at its anchor or hides when occluded', () => {
  expect(
    labelPosition({ anchor: facing, needsMarker: false }, camera, size, 1, bounds, null, label),
  ).toEqual({ name: [300, 300] });
  for (const anchor of [hidden, covered]) {
    expect(
      labelPosition({ anchor, needsMarker: false }, camera, size, 1, bounds, null, label),
    ).toBeNull();
  }
});

test.each([hidden, covered])(
  'an occluded anchor uses a pointer label inside the uncovered viewport (%#)',
  (anchor) => {
    const place = (x: number, y: number) =>
      labelPosition({ anchor, needsMarker: false }, camera, size, 1, bounds, { x, y }, label);
    expect(place(10, 52)).toEqual({ name: [50, 72] });
    expect(place(595, 395)).toEqual({ name: [550, 375] });
    expect(place(300, 401)).toBeNull();
  },
);

test('inScreenBounds rejects labels when the sheet covers the full viewport', () => {
  expect(inScreenBounds([720, 450], { left: 0, top: 450, right: 1440, bottom: 450 })).toBe(false);
});

test.each(['hk', 'sg', 'mt'])(
  'a small landmass keeps its location visible below the name (%s)',
  (code) => {
    const entry = namedEntry(code, byIsoRings)!;
    const view = new PerspectiveCamera(45, 1, 0.1, 100);
    view.position.copy(entry.anchor).multiplyScalar(3.5);
    view.lookAt(0, 0, 0);
    view.updateMatrixWorld();
    const placement = labelPosition(entry, view, size, 1, bounds, null, label)!;
    expect(placement.marker?.[0]).toBeCloseTo(300);
    expect(placement.marker?.[1]).toBeCloseTo(300);
    expect(placement.name[1]).toBeCloseTo(280);
  },
);

test('the name fits near a corner without moving the marker off magnified land', () => {
  const anchor = new Vector3(0.2, 0, Math.sqrt(0.96));
  const marker = projectLabelPoint(anchor, camera, size, 1.2);
  const edge = { ...bounds, top: marker[1] - 1, right: marker[0] + 5 };
  expect(
    labelPosition({ anchor, needsMarker: true }, camera, size, 1.2, edge, null, label),
  ).toEqual({
    marker,
    name: [edge.right - label.offsetWidth / 2, marker[1] + 20],
  });
});

test('a fallback name cannot mark the cursor or centre as the hidden landmass', () => {
  expect(
    labelPosition({ anchor: hidden, needsMarker: true }, camera, size, 1, bounds, 'centre', label),
  ).toEqual({ name: [300, 300] });
  expect(
    labelPosition(
      { anchor: covered, needsMarker: true },
      camera,
      size,
      1,
      bounds,
      { x: 120, y: 200 },
      label,
    ),
  ).toEqual({ name: [120, 180] });
  expect(
    labelPosition({ anchor: covered, needsMarker: true }, camera, size, 1, bounds, null, label),
  ).toBeNull();
});

test('the name moves beside the marker when the sheet leaves too little height', () => {
  const strip = { ...bounds, top: 290, bottom: 309 };
  const placement = labelPosition(
    { anchor: facing, needsMarker: true },
    camera,
    size,
    1,
    strip,
    null,
    label,
  )!;
  expect(placement.marker).toEqual([300, 300]);
  expect(Math.abs(placement.name[0] - 300)).toBeGreaterThanOrEqual(label.offsetWidth / 2 + 8);
  expect(placement.name[1]).toBe(300);
});
