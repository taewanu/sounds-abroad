import { expect, test } from 'vitest';

import { createMotionSpin } from './motion-spin';

test.each([10, 30, 60, 120])(
  'a held tilt accelerates up to a cap and neutral stops it at %i fps',
  (fps) => {
    const spin = createMotionSpin();
    const step = () => spin.advance(1 / fps, 2.5);
    spin.steer({ ready: true, tilt: 1, flick: 0 });
    const start = step();
    expect(start.speed).toBeGreaterThan(0);
    for (let i = 1; i < fps; i++) step();
    const steady = step();
    expect(steady.speed).toBeGreaterThan(start.speed);
    const next = step();
    expect(next.speed).toBe(steady.speed);
    expect((steady.offset - next.offset) * fps).toBeCloseTo(steady.speed);
    expect(steady.offset).toBeLessThan(0);
    spin.steer({ ready: true, tilt: 0, flick: 0 });
    for (let i = 0; i < fps; i++) step();
    expect(step().speed).toBe(0);
    expect(step().offset).toBe(step().offset);
  },
);

test('a new deliberate flick can reverse a slowing spin', () => {
  const spin = createMotionSpin();
  spin.steer({ ready: true, tilt: 0, flick: 1 });
  const first = spin.advance(0.02, 2.5);
  expect(first.speed).toBeGreaterThan(0);
  for (let i = 0; i < 20; i++) spin.advance(0.02, 2.5);
  spin.steer({ ready: true, tilt: 0, flick: -1 });
  const second = spin.advance(0.02, 2.5);
  expect(second.flicks).toBe(2);
  expect(second.speed).toBe(-first.speed);
});
