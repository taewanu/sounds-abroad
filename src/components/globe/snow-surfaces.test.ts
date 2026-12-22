import { PerspectiveCamera, Vector3 } from 'three';
import { expect, test } from 'vitest';

import { createSnowfall } from './snow';
import { createSnowCap } from './snow-cap';
import { createSnowLedge, ledgeCapacity } from './snow-ledges';

test('the cap covers the combined projected area of the remaining flakes', () => {
  const cap = createSnowCap();
  const distance = 3.5;
  function projectedArea() {
    cap.update(distance);
    const points = [];
    for (let i = 0; i < cap.positions.length; i += 3) {
      const p = new Vector3().fromArray(cap.positions, i);
      points.push(p.divideScalar(distance - p.z));
    }
    let area = 0;
    for (let i = 0; i < cap.indices.length; i += 3) {
      const a = points[cap.indices[i]];
      const b = points[cap.indices[i + 1]];
      const c = points[cap.indices[i + 2]];
      area += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
    }
    return area;
  }
  for (const count of [1, 100]) {
    let expected = 0;
    for (let i = 0; i < count; i++) {
      const position = new Vector3(0.01 * (i % 7), 0.95, 0.2 + 0.1 * (i % 3)).normalize();
      const diameter = i % 2 ? 0.01 : 0.018;
      cap.add(position, diameter, distance);
      expected += Math.PI * (diameter / (2 * (distance - position.z))) ** 2;
    }
    expect(projectedArea() / expected).toBeCloseTo(1, 3);
    expect(projectedArea()).toBe(0);
  }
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
  const diameters = () => snow.details.slice(0, count * 4).filter((_, i) => i % 4 === 0);
  const resting = diameters();
  bounds.top += 30;
  expect(frame()).toBe(count);
  expect(diameters()).toEqual(resting);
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
