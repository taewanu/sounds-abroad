import { PerspectiveCamera, Vector3 } from 'three';
import { expect, test } from 'vitest';

import { inScreenBounds, labelPosition, projectLabelPoint } from './country-name-pick';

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
  expect(labelPosition(anchor, camera, size, 1.2, bounds, { x: 370, y: 314 }, label)).toEqual(
    projectLabelPoint(anchor, camera, size, 1.2),
  );
});

test('a selected name without a hover stays at its anchor or hides when occluded', () => {
  expect(labelPosition(facing, camera, size, 1, bounds, null, label)).toEqual([300, 300]);
  for (const anchor of [hidden, covered]) {
    expect(labelPosition(anchor, camera, size, 1, bounds, null, label)).toBeNull();
  }
});

test.each([hidden, covered])(
  'an occluded anchor uses a pointer label inside the uncovered viewport (%#)',
  (anchor) => {
    const place = (x: number, y: number) =>
      labelPosition(anchor, camera, size, 1, bounds, { x, y }, label);
    expect(place(10, 52)).toEqual([50, 72]);
    expect(place(595, 395)).toEqual([550, 375]);
    expect(place(300, 401)).toBeNull();
  },
);

test('inScreenBounds rejects labels when the sheet covers the full viewport', () => {
  expect(inScreenBounds([720, 450], { left: 0, top: 450, right: 1440, bottom: 450 })).toBe(false);
});
