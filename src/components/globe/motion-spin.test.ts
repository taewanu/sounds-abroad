import { expect, test } from 'vitest';

import { createMotionSpin } from './motion-spin';
import { EL_LIMIT } from './spin-feel';

const origin = { az: 0.3, el: 0.2 };
const destination = { az: -2, el: -0.4, code: 'target' };
const rest = { ready: true, tilt: 0, pitch: 0, flick: 0 } as const;
const draw = () => destination;

test.each([10, 30, 60, 120])(
  'a held tilt accelerates up to a cap and neutral stops it at %i fps',
  (fps) => {
    const spin = createMotionSpin(draw);
    const step = () => spin.advance(1 / fps, origin);
    spin.steer({ ...rest, tilt: 1 });
    const start = step();
    expect(start.speed).toBeGreaterThan(0);
    for (let i = 1; i < fps; i++) step();
    const steady = step();
    expect(steady.speed).toBeGreaterThan(start.speed);
    const next = step();
    expect(next.speed).toBe(steady.speed);
    expect((steady.az - next.az) * fps).toBeCloseTo(steady.speed);
    expect(steady.az).toBeLessThan(origin.az);
    spin.steer(rest);
    for (let i = 0; i < fps; i++) step();
    expect(step().speed).toBe(0);
    expect(step().az).toBe(step().az);
  },
);

test.each([-1, 1])('pitch stops at the pole guard and returns immediately (%i)', (sign) => {
  const spin = createMotionSpin(draw);
  spin.steer({ ...rest, pitch: sign, tilt: sign });
  for (let i = 0; i < 150; i++) spin.advance(0.02, origin);
  const edge = spin.advance(0.02, origin);
  expect(edge.el).toBe(sign * EL_LIMIT);
  expect(edge.verticalSpeed).toBe(0);
  expect((origin.az - edge.az) * sign).toBeGreaterThan(0);
  spin.steer({ ...rest, pitch: -sign });
  expect(Math.abs(spin.advance(0.02, origin).el)).toBeLessThan(EL_LIMIT);
});

test.each([30, 60, 120])(
  'a flick slows through full turns and holds its landing before accepting fresh tilt at %i fps',
  (fps) => {
    for (const flick of [-1, 1] as const) {
      const spin = createMotionSpin(draw);
      const step = () => spin.advance(1 / fps, origin);
      const tilt = { ...rest, tilt: 1, pitch: 1 };
      spin.steer(tilt);
      step();
      spin.steer({ ...rest, flick });
      let frame = step();
      expect(frame.spinning).toBe(true);
      let frames = 0;
      while (frame.spinning && frames++ < fps * 4) {
        spin.steer(tilt);
        const next = step();
        expect(next.speed * flick).toBeLessThanOrEqual(frame.speed * flick);
        expect((frame.az - next.az) * flick).toBeGreaterThanOrEqual(0);
        frame = next;
      }
      expect(frame.landed).toBe(destination.code);
      expect((origin.az - frame.az) * flick).toBeGreaterThan(4 * Math.PI);
      expect(Math.cos(frame.az - destination.az)).toBeCloseTo(1);
      expect(frame.el).toBeCloseTo(destination.el);
      for (let i = 0; i < fps / 2; i++) {
        spin.steer(tilt);
        expect(step()).toEqual(frame);
      }
      for (let i = 0; i < 4; i++) expect(step()).toEqual(frame);
      spin.steer(tilt);
      const moving = step();
      expect(moving.speed).toBeGreaterThan(0);
      expect(moving.speed).toBeLessThan(0.5);
      expect(moving.verticalSpeed).toBeGreaterThan(0);
      expect(moving.landed).toBeNull();
    }
  },
);

test('a new deliberate flick can reverse a slowing spin', () => {
  const spin = createMotionSpin(draw);
  spin.steer({ ...rest, flick: 1 });
  expect(spin.advance(0.02, origin).speed).toBeGreaterThan(0);
  for (let i = 0; i < 20; i++) spin.advance(0.02, origin);
  spin.steer({ ...rest, flick: -1 });
  const second = spin.advance(0.02, origin);
  expect(second.flicks).toBe(2);
  expect(second.speed).toBeLessThan(0);
});
