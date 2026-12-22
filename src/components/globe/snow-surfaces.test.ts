import { PerspectiveCamera, Vector3 } from 'three';
import { expect, test } from 'vitest';

import { createSnowfall } from './snow';
import { createSnowCap } from './snow-cap';
import { createSnowLedge, ledgeCapacity } from './snow-ledges';

test('nearby deposits build one raised surface that clears when the snow breaks loose', () => {
  const cap = createSnowCap();
  const peak = () => {
    cap.update();
    let highest = 0;
    const point = new Vector3();
    for (let i = 0; i < cap.positions.length; i += 3) {
      highest = Math.max(highest, point.fromArray(cap.positions, i).length());
    }
    return highest;
  };
  expect(peak()).toBeLessThan(1);
  const centre = new Vector3(0, 0.95, 0.3);
  cap.add(centre, 1);
  const first = peak();
  expect(first).toBeGreaterThan(1);
  cap.add(centre, 1);
  cap.add(new Vector3(0.015, 0.95, 0.3), 1);
  expect(peak()).toBeGreaterThan(first);
  expect(peak()).toBeLessThan(1);
});

function surface(name: Parameters<typeof createSnowLedge>[0]) {
  const camera = new PerspectiveCamera(55, 1);
  camera.position.z = 3.5;
  const snow = createSnowfall(ledgeCapacity);
  snow.flakes.length = 0;
  const bank = createSnowLedge(name);
  const canvas = { left: 0, top: -100, width: 800, height: 800 };
  const bounds = { left: 0, top: 500, width: 800, height: 300 };
  const frame = () => bank.update(snow, 0, canvas, bounds, camera, 1 / 30);
  return { snow, bank, frame, bounds, canvas, camera };
}

test('snow follows a slow drag in screen space and sheds on a fast drag', () => {
  const { snow, frame, bounds, canvas, camera } = surface('sheet');
  const screenY = () =>
    canvas.top +
    canvas.height / 2 -
    (snow.positions[1] * canvas.height * camera.projectionMatrix.elements[5]) /
      (2 * (camera.position.z - snow.positions[2]));
  const count = frame();
  expect(count).toBeGreaterThan(0);
  const y = screenY();
  bounds.top += 2;
  canvas.top += 1;
  expect(frame()).toBe(count);
  expect(screenY() - y).toBeCloseTo(2);
  bounds.top += 30;
  frame();
  const released = screenY();
  frame();
  expect(screenY()).toBeLessThan(released);
  for (let i = 0; i < 20; i++) frame();
  expect(frame()).toBe(0);
});

test('a button sheds snow on activation and catches fresh flakes crossing the rim', () => {
  const { snow, bank, frame, bounds, canvas } = surface('shuffle');
  Object.assign(bounds, { left: 378, width: 44, height: 44, top: 16 });
  expect(frame()).toBeGreaterThan(0);
  bank.press();
  for (let i = 0; i < 22; i++) frame();
  expect(frame()).toBe(0);
  const flake = createSnowfall().flakes[0];
  flake.position.set(0, 0, 1.2);
  canvas.top = bounds.top - canvas.height / 2 + 0.1;
  snow.flakes.push(flake);
  expect(frame()).toBe(1);
  bounds.top = -10;
  expect(frame()).toBe(0);
});
