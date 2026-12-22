import { PerspectiveCamera } from 'three';
import { expect, test } from 'vitest';

import { createSnowfall, isSnowSeason } from './snow';

test('snow runs from December through February in local time', () => {
  expect(Array.from({ length: 12 }, (_, month) => month).filter(isSnowSeason)).toEqual([0, 1, 11]);
});

function landing() {
  const camera = new PerspectiveCamera(55, 1);
  camera.position.z = 3.5;
  const snow = createSnowfall();
  const frame = () => snow.update(camera, 800, 1 / 30);
  frame();
  const flake = snow.flakes.find((f) => f.depth > 0 && f.depth < 1)!;
  flake.position.set(0, Math.sqrt(1 - 0.3 ** 2), 0.3);
  flake.state = 'falling';
  frame();
  expect(flake.state).toBe('resting');
  return { camera, flake, frame };
}

test('snow moves with a slow turn and breaks loose under a fast spin', () => {
  const { camera, flake, frame } = landing();
  const start = flake.position.clone();
  camera.rotation.y = 0.005;
  frame();
  expect(flake.state).toBe('resting');
  expect(flake.position.clone().applyQuaternion(camera.quaternion).distanceTo(start)).toBeLessThan(
    1e-6,
  );

  camera.rotation.y += 0.15;
  frame();
  expect(flake.state).toBe('loose');
  expect(flake.velocity.x).toBeLessThan(0);
  for (let i = 0; i < 20; i++) {
    frame();
    expect(flake.position.length()).toBeGreaterThanOrEqual(1 - 1e-6);
  }
  expect(flake.position.y).toBeLessThan(start.y);
});

test('settled flakes return above the globe even when it stays still', () => {
  const { flake, frame } = landing();
  for (let i = 0; i < 1100 && flake.state === 'resting'; i++) frame();
  expect(flake.state).toBe('falling');
  expect(flake.position.y).toBeGreaterThan(1);
});
