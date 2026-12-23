import { PerspectiveCamera } from 'three';
import { expect, test } from 'vitest';

import { createSnowfall, isSnowSeason } from './snow';

test('snow runs from December through February in local time', () => {
  expect(Array.from({ length: 12 }, (_, month) => month).filter(isSnowSeason)).toEqual([0, 1, 11]);
});

test('foreground snow keeps falling through a camera approach and re-entry', () => {
  const camera = new PerspectiveCamera(55, 1);
  const snow = createSnowfall();
  const frame = (distance: number) => {
    camera.position.z = distance;
    snow.update(camera, 800, 1 / 60);
  };
  frame(3.5);
  const flake = snow.flakes.at(-1)!;
  flake.depth = 2.75;
  flake.position.set(0, 0, flake.depth);
  for (const distance of [3.2, 3.1, 2.95, 2.95, 3.5]) {
    const y = flake.position.y;
    frame(distance);
    expect(flake.position.y).toBeCloseTo(y - flake.speed / 60, 7);
    expect(distance - flake.position.z).toBeCloseTo(0.75);
  }
  flake.state = 'caught';
  frame(2.95);
  expect(2.95 - flake.position.z).toBeCloseTo(0.75);
  const y = flake.position.y;
  frame(2.95);
  expect(flake.position.y).toBeCloseTo(y - flake.speed / 60, 7);
});

function landing(grip = 0.8) {
  const camera = new PerspectiveCamera(55, 1);
  camera.position.z = 3.5;
  const snow = createSnowfall();
  const frame = () => snow.update(camera, 800, 1 / 30);
  frame();
  const flake = snow.flakes.find((f) => f.depth > 0 && f.depth < 1)!;
  flake.position.set(0, Math.sqrt(1 - 0.3 ** 2), 0.3);
  flake.state = 'falling';
  flake.grip = grip;
  frame();
  expect(flake.state).toBe('resting');
  return { camera, flake, frame, snow };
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

test('only the remaining snow breaks loose during a thaw', () => {
  const { camera, flake, frame, snow } = landing();
  const diameter = flake.size;
  flake.meltAt = snow.material.uniforms.time.value + 1 / 30 + 0.25;
  frame();
  expect(flake.size).toBeCloseTo(diameter / 2, 7);
  camera.rotation.y = 0.15;
  frame();
  expect(flake.state).toBe('loose');
  expect(flake.size).toBeCloseTo(diameter / 2, 7);
});

test('a delayed frame carries the actual surface speed into flight', () => {
  const { camera, flake, snow } = landing(0);
  const start = flake.position.clone();
  const elapsed = 0.2;
  camera.rotation.y = 0.1;
  const rotated = start.clone().applyQuaternion(camera.quaternion.clone().invert());
  snow.update(camera, 800, elapsed);
  expect(flake.state).toBe('loose');
  expect(flake.velocity.x).toBeCloseTo((rotated.x - start.x) / elapsed + rotated.x * 0.12, 6);
});

test('a fast spin lifts loose powder above the crown before it falls back', () => {
  const { camera, flake, frame } = landing(0);
  camera.rotation.y = 0.15;
  frame();
  for (let i = 0; i < 7; i++) frame();
  expect(flake.position.y).toBeGreaterThan(1.04);
  for (let i = 0; i < 24; i++) frame();
  expect(flake.position.y).toBeLessThan(1);
});

test('a detached clump rebounds outward when it hits the globe', () => {
  const { flake, frame } = landing();
  flake.state = 'loose';
  flake.position.set(0, 1.01, 0);
  flake.velocity.set(0.4, -1, 0);
  frame();
  expect(flake.velocity.y).toBeGreaterThan(0);
  expect(flake.velocity.y).toBeLessThan(1);
  expect(flake.velocity.x).toBeGreaterThan(0);
});

test('settled flakes return above the globe even when it stays still', () => {
  const { flake, frame } = landing();
  for (let i = 0; i < 1100 && flake.state === 'resting'; i++) frame();
  expect(flake.state).toBe('falling');
  expect(flake.position.y).toBeGreaterThan(1);
});

test.each([-1, 1])(
  'a spin carries nearby snow around the rim and the air gradually stills (%i)',
  (direction) => {
    const camera = new PerspectiveCamera(55, 1);
    camera.position.z = 3.5;
    const snow = createSnowfall();
    const frame = () => snow.update(camera, 800, 1 / 30);
    frame();
    const [near, far] = snow.flakes;
    function sample() {
      near.position.set(0, 1.1, 0.45);
      far.position.set(0, 1.1, -2.5);
      for (const f of [near, far]) {
        f.state = 'falling';
        f.wind = 0;
        f.phase = 0;
        f.grip = 0.5;
      }
      frame();
      return direction * (near.position.x - far.position.x);
    }
    expect(sample()).toBeCloseTo(0);
    camera.rotation.y = -direction * 0.35;
    const gust = sample();
    expect(gust).toBeGreaterThan(0.02);
    const afterRelease = sample();
    expect(afterRelease).toBeGreaterThan(0);
    expect(afterRelease).toBeLessThan(gust);
    for (let i = 0; i < 100; i++) frame();
    expect(sample()).toBeCloseTo(0, 5);
  },
);

test('fresh powder slips downhill when the underlying drift is too deep', () => {
  const { flake, frame, snow } = landing(0.3);
  snow.flakes.length = 0;
  frame();
  snow.flakes.push(flake);
  flake.state = 'falling';
  flake.position.set(0.35, Math.sqrt(1 - 0.35 ** 2 - 0.3 ** 2), 0.3);
  flake.wind = 0;
  frame();
  expect(flake.state).toBe('resting');
  const start = flake.position.clone();
  for (let i = 0; i < 55; i++) snow.cap.add(start, 0.017, 3.5);
  snow.cap.update(3.5);
  flake.state = 'falling';
  frame();
  expect(flake.state).toBe('loose');
  for (let i = 0; i < 10; i++) frame();
  expect(flake.position.x).toBeGreaterThan(start.x);
  expect(flake.position.y).toBeLessThan(start.y);
});

test('the spin reaches the outer snowfall and weakens with distance', () => {
  const { camera, frame, snow } = landing();
  const [near, far] = snow.flakes;
  for (const f of [near, far]) {
    f.state = 'falling';
    f.phase = 0;
    f.wind = 0;
    f.grip = 0.5;
    f.position.set(0, f === near ? 1.12 : 2.4, -0.15);
  }
  camera.rotation.y = -0.35;
  frame();
  expect(far.position.x).toBeGreaterThan(0.005);
  expect(near.position.x).toBeGreaterThan(far.position.x);
});

test.each([-1, 1])('a faster spin pulls snow inward in either direction (%i)', (direction) => {
  function pull(turn: number, radius: number) {
    const { camera, snow, frame, flake } = landing();
    flake.state = 'falling';
    flake.position.set(radius, 0, 0);
    flake.wind = 0;
    flake.speed = 0;
    flake.phase = -(snow.material.uniforms.time.value + 1 / 30) * (1.4 + flake.grip);
    camera.rotation.y = direction * turn;
    frame();
    return radius - flake.position.length();
  }
  expect(pull(0, 1.45)).toBeCloseTo(0, 6);
  const slow = pull(0.1, 1.45);
  const fast = pull(0.35, 1.45);
  expect(slow).toBeGreaterThan(0);
  expect(fast).toBeGreaterThan(slow);
  expect(fast).toBeGreaterThan(pull(0.35, 1.85));
});

test('a spin bends ejected powder back toward the globe without cancelling its launch', () => {
  const { camera, frame, flake } = landing();
  flake.state = 'loose';
  flake.position.set(1.25, 0, 0);
  flake.velocity.set(0.12, 0, 0);
  camera.rotation.y = 0.35;
  frame();
  expect(flake.velocity.x).toBeGreaterThan(0);
  for (let i = 0; i < 6; i++) frame();
  expect(flake.velocity.x).toBeLessThan(0);
  expect(flake.position.length()).toBeGreaterThanOrEqual(1);
});

test('at equal distance the spin draws in rim snow more than foreground or background snow', () => {
  const { camera, frame, snow } = landing();
  const radius = 1.4;
  const depths = [-1.25, 0.32, 1.25];
  const flakes = snow.flakes.slice(0, depths.length);
  for (const [i, f] of flakes.entries()) {
    const z = depths[i];
    f.position.set(Math.sqrt(radius ** 2 - z ** 2), 0, z);
    f.state = 'falling';
    f.speed = f.wind = 0;
    f.grip = 0.5;
    f.phase = -(snow.material.uniforms.time.value + 1 / 30) * (1.4 + f.grip);
  }
  camera.rotation.y = 0.35;
  frame();
  const [behind, rim, front] = flakes.map((f) => radius - f.position.length());
  expect(rim).toBeGreaterThan(0);
  expect(Math.abs(behind)).toBeLessThan(rim / 4);
  expect(Math.abs(front)).toBeLessThan(rim / 4);
});

test.each([-1, 1])('repeated spins leave a curtain of snow on both sides (%i)', (direction) => {
  const camera = new PerspectiveCamera(55, 1.2);
  camera.position.z = 3.5;
  const snow = createSnowfall();
  const frame = () => snow.update(camera, 800, 1 / 30);
  frame();
  snow.flakes.length = 80;
  const sides = [-1, 1].map((sign, i) => {
    const flakes = snow.flakes.slice(40 * i, 40 * (i + 1));
    for (const [j, f] of flakes.entries()) {
      f.position.set(sign * (1.4 + (j % 5) * 0.13), Math.floor(j / 5) * 0.25 - 0.875, 0.35);
      f.state = 'falling';
      f.speed = 0.18;
      f.wind = 0;
      f.grip = 0.5;
      f.phase = j;
    }
    return { flakes, sign };
  });
  for (let i = 0; i < 90; i++) {
    if (i % 30 < 15) camera.rotation.y += direction * 0.105;
    frame();
  }
  for (const { flakes, sign } of sides) {
    const remaining = flakes.filter(({ position: p }) => {
      const scale = camera.projectionMatrix.elements[5] / (3.5 - p.z);
      const x = (sign * p.x * scale) / camera.aspect;
      return x > 0.6 && x < 1 && Math.abs(p.y * scale) < 1;
    });
    expect(remaining.length).toBeGreaterThan(flakes.length / 2);
  }
});
