import { PerspectiveCamera, Vector3 } from 'three';
import { expect, test } from 'vitest';

import { createSnowfall } from './snow';
import { createSnowCap } from './snow-cap';
import { createLedgeSnow } from './snow-ledges';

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

function ledgeScene() {
  const camera = new PerspectiveCamera(55, 1);
  camera.position.z = 3.5;
  const snow = createSnowfall();
  snow.flakes.length = 1;
  const flake = snow.flakes[0];
  const banks = createLedgeSnow();
  const canvas = { left: 0, top: -100, width: 800, height: 800 };
  const focal = (canvas.height * camera.projectionMatrix.elements[5]) / 2;
  const sheet = { left: 0, top: 400, width: 800, height: 300 };
  const bounds = new Map([['sheet', sheet]]);
  function frame(targetTop: number | null = 0) {
    for (const edge of banks.surfaces) {
      const b = bounds.get(edge.name);
      banks.measure(edge, b && { ...b }, 1 / 30);
    }
    banks.update(snow, canvas, camera, 1 / 30, targetTop ?? undefined);
  }
  function land(y: number, size = 4) {
    flake.position.set(0, ((300 - y - 1) * 2.3) / focal, 1.2);
    flake.size = (size * 2.3) / focal;
    flake.previousY = (300 - y + 1) / focal;
    flake.state = 'falling';
    frame();
  }
  return { bounds, banks, sheet, canvas, frame, land, flake };
}

test('a moving sheet releases the same grain and can catch it again after a long fall', () => {
  const { banks, sheet, frame, land, flake } = ledgeScene();
  land(sheet.top);
  const [grain] = banks.grains;
  expect(flake.state).toBe('caught');
  const start = grain.y;
  const size = grain.size;
  sheet.top += 2;
  frame();
  expect(grain.y - start).toBeCloseTo(2);
  sheet.top += 200;
  frame();
  expect(grain.support).toBeUndefined();
  expect(grain.y).toBeLessThan(start + 6);
  for (let i = 0; i < 20; i++) frame();
  expect(grain.y).toBeGreaterThan(start + 50);
  expect(banks.grains[0]).toBe(grain);
  for (let i = 0; i < 20; i++) frame();
  expect(grain.support?.name).toBe('sheet');
  expect(grain.size).toBe(size);
});

test('powder that misses the moving rim can land on the handle', () => {
  const { banks, bounds, sheet, frame, land } = ledgeScene();
  land(sheet.top, 5.5);
  sheet.top += 120;
  bounds.set('grip', { top: sheet.top + 12, left: 376, width: 48, height: 6 });
  frame();
  const [grain] = banks.grains;
  grain.vx = 0;
  grain.x = 400;
  for (let i = 0; i < 35; i++) frame();
  expect(grain.support?.name).toBe('grip');
});

test('closing the map drops its snow onto the sheet without losing grains', () => {
  const { banks, bounds, frame, land } = ledgeScene();
  bounds.set('map', { top: 65, left: 200, width: 400, height: 300 });
  land(65);
  const [grain] = banks.grains;
  expect(grain.support?.name).toBe('map');
  bounds.delete('map');
  for (let i = 0; i < 24; i++) frame();
  expect(grain.y).toBeGreaterThan(120);
  expect(grain.support).toBeUndefined();
  for (let i = 0; i < 20; i++) frame();
  expect(grain.support?.name).toBe('sheet');
  expect(banks.grains).toHaveLength(1);
});

test('a pressed control releases snow until it falls out of the viewport', () => {
  const { banks, bounds, frame, land } = ledgeScene();
  bounds.clear();
  bounds.set('shuffle', { top: 16, left: 378, width: 44, height: 44 });
  land(16);
  const [grain] = banks.grains;
  const button = banks.surfaces.find((s) => s.name === 'shuffle')!;
  button.pressed = true;
  for (let i = 0; i < 30; i++) frame();
  expect(grain.y).toBeGreaterThan(150);
  expect(banks.grains).toHaveLength(1);
  for (let i = 0; i < 30; i++) frame();
  expect(banks.grains).toHaveLength(0);
});

test('an overloaded patch of the sheet stops catching snow', () => {
  const { banks, land, sheet, flake } = ledgeScene();
  for (let i = 0; i < 12; i++) land(sheet.top);
  expect(banks.grains.length).toBeGreaterThan(1);
  expect(banks.grains.length).toBeLessThan(12);
  expect(flake.state).toBe('falling');
});

test('lifting the canvas past a stationary button does not create a downward crossing', () => {
  const { bounds, banks, canvas, frame, land } = ledgeScene();
  bounds.set('shuffle', { top: 16, left: 378, width: 44, height: 44 });
  frame();
  canvas.top -= 10;
  land(26);
  expect(banks.grains).toHaveLength(0);
});

test('an upward drag carries the pile before shedding it in stages over the sheet', () => {
  const { banks, bounds, sheet, frame, land } = ledgeScene();
  for (const size of [2, 4, 6]) land(sheet.top, size);
  const grains = [...banks.grains];
  const starts = grains.map((g) => g.y);
  const grip = { top: sheet.top + 12, left: 376, width: 48, height: 6 };
  bounds.set('grip', grip);
  function lift() {
    sheet.top -= 30;
    grip.top -= 30;
    frame(190);
  }
  lift();
  for (const [i, g] of grains.entries()) {
    expect(g.support?.name).toBe('sheet');
    expect(starts[i] - g.y).toBeCloseTo(30);
  }
  for (let i = 0; i < 4; i++) lift();
  expect(grains.every((g) => g.support?.name === 'sheet')).toBe(true);
  lift();
  expect(grains.some((g) => !g.support && g.vy < 0)).toBe(true);
  expect(grains.some((g) => g.support)).toBe(true);
  lift();
  frame(190);
  expect(grains.every((g) => !g.support)).toBe(true);
  expect(grains.every((g) => g.y < starts[0] - 90)).toBe(true);
  for (let i = 0; i < 36; i++) frame();
  expect(grains.every((g) => g.y > sheet.top + 20 && !g.support)).toBe(true);
  for (let i = 0; i < 40; i++) frame();
  expect(banks.grains).toHaveLength(0);
});

test('a snap to the top releases powder at the new rim even in a single frame', () => {
  const { banks, sheet, frame, land } = ledgeScene();
  land(sheet.top);
  const [grain] = banks.grains;
  sheet.top = 0;
  frame();
  expect(grain.support).toBeUndefined();
  expect(grain.y).toBeLessThan(1);
  for (let i = 0; i < 36; i++) frame();
  expect(grain.y).toBeGreaterThan(1);
});

test('a gap between drag events keeps the grip snow riding until the sheet stops', () => {
  const { banks, sheet, bounds, frame, land } = ledgeScene();
  land(sheet.top, 5.5);
  sheet.top += 100;
  const grip = { top: sheet.top + 12, left: 376, width: 48, height: 6 };
  bounds.set('grip', grip);
  frame();
  const [grain] = banks.grains;
  grain.vx = 0;
  grain.x = 400;
  for (let i = 0; i < 35; i++) frame();
  expect(grain.support?.name).toBe('grip');
  grip.top -= 50;
  sheet.top -= 50;
  frame();
  frame();
  expect(grain.support?.name).toBe('grip');
  grip.top -= 25;
  sheet.top -= 25;
  frame();
  expect(grain.y).toBeCloseTo(grip.top - grain.size * 0.23);
  for (let i = 0; i < 8; i++) frame();
  expect(grain.support?.name).toBe('grip');
  frame(sheet.top);
  expect(grain.support).toBeUndefined();
});

test.each([6, 48])('snow rides the rim through most of a full expansion in %i frames', (steps) => {
  const { banks, sheet, frame, land } = ledgeScene();
  sheet.height = 800;
  sheet.top = 520;
  for (const size of [2, 4, 6]) land(sheet.top, size);
  const pile = [...banks.grains];
  const lift = (step: number) => {
    sheet.top = 520 * (1 - step / steps);
    frame();
  };
  const carriedSteps = Math.floor(steps * 0.75);
  for (let i = 1; i <= carriedSteps; i++) {
    lift(i);
    for (const grain of pile) {
      expect(grain.support?.name).toBe('sheet');
      expect(Math.abs(grain.y - sheet.top)).toBeLessThan(8);
    }
  }
  for (let i = carriedSteps + 1; i <= steps; i++) lift(i);
  expect(pile.every((g) => g.y < 115 && !g.support)).toBe(true);
  for (let i = 0; i < 35; i++) frame();
  expect(pile.every((g) => g.y > 40 && !g.support)).toBe(true);
});

test('a short lift carries powder above the rim even as the sheet brakes', () => {
  const { banks, sheet, frame, land } = ledgeScene();
  sheet.height = 800;
  sheet.top = 720;
  land(sheet.top);
  const [grain] = banks.grains;
  for (const top of [710, 685, 645, 605, 570, 545, 530]) {
    sheet.top = top;
    frame();
  }
  expect(grain.support?.name).toBe('sheet');
  sheet.top = 520;
  for (let i = 0; i < 8; i++) frame(520);
  expect(grain.y).toBeLessThan(sheet.top - 15);
  for (let i = 0; i < 36; i++) frame(520);
  expect(grain.y).toBeGreaterThan(sheet.top);
  expect(grain.support).toBeUndefined();
});

test('a release frees its column before the rest of the pile moves', () => {
  const { banks, sheet, frame, land } = ledgeScene();
  land(sheet.top, 2);
  land(sheet.top, 6);
  const [small, large] = banks.grains;
  sheet.top -= 85;
  frame(300);
  expect(small.support).toBeUndefined();
  expect(large.support?.name).toBe('sheet');
  expect(large.y).toBeCloseTo(sheet.top - large.size * 0.23);
});

test('the last fraction of a lift releases even the largest grains', () => {
  const { banks, sheet, frame, land } = ledgeScene();
  land(sheet.top, 6.3);
  sheet.top -= 9.6;
  frame(390);
  expect(banks.grains[0].support).toBeUndefined();
});

test('lowering the sheet after a lift lets airborne snow land on it again', () => {
  const { banks, sheet, frame, land } = ledgeScene();
  land(sheet.top);
  const [grain] = banks.grains;
  sheet.top -= 100;
  frame(sheet.top);
  expect(grain.support).toBeUndefined();
  sheet.top += 100;
  for (let i = 0; i < 65; i++) frame();
  expect(banks.grains[0]).toBe(grain);
  expect(grain.support?.name).toBe('sheet');
});

test('a small tug and layout changes keep the pile on the rim', () => {
  const { banks, sheet, frame, land } = ledgeScene();
  land(sheet.top);
  const [grain] = banks.grains;
  sheet.top += 2;
  frame();
  sheet.top -= 2;
  frame(null);
  for (const change of [-1, -100, 101]) {
    sheet.height += change;
    sheet.top += change * 0.65;
    frame(null);
    expect(grain.support?.name).toBe('sheet');
    expect(grain.y).toBeCloseTo(sheet.top - grain.size * 0.23);
  }
});
