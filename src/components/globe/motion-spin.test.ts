import { expect, test } from 'vitest';

import { createMotionDetector } from './motion-detector';
import { createMotionSpin } from './motion-spin';
import { EL_LIMIT } from './spin-feel';

const origin = { az: 0.3, el: 0.2 };
const destination = { az: -2, el: -0.4, code: 'target' };
const rest = { ready: true, tilt: 0, pitch: 0, flick: 0, quiet: true } as const;
const draw = () => destination;

test('a light boost preserves the distance left in a strong spin', () => {
  function travel(boost: boolean) {
    const spin = createMotionSpin((previous) => ({ ...destination, az: previous ? -1 : 0.3 }));
    spin.steer({ ...rest, forward: 12 });
    const start = { ...origin, az: 0 };
    let frame = spin.advance(1 / 60, start);
    for (let i = 1; i < 400 && frame.spinning; i++) {
      if (i === 15 && boost) spin.steer({ ...rest, forward: 4 });
      frame = spin.advance(1 / 60, start);
    }
    expect(frame.landed).toBe(destination.code);
    expect(Math.cos(frame.az - 0.3)).toBeCloseTo(1);
    return -frame.az;
  }
  expect(travel(true)).toBeGreaterThanOrEqual(travel(false));
});

test('a stronger push travels farther and lands on the drawn country', () => {
  const distances = [4, 8, 12].map((forward) => {
    const spin = createMotionSpin(draw);
    spin.steer({ ...rest, forward });
    let frame = spin.advance(0.02, origin);
    expect(frame.spinning).toBe(true);
    for (let i = 0; i < 250 && frame.spinning; i++) frame = spin.advance(0.02, origin);
    expect(frame.landed).toBe(destination.code);
    expect(Math.cos(frame.az - destination.az)).toBeCloseTo(1);
    return origin.az - frame.az;
  });
  expect(distances[1]).toBeGreaterThan(distances[0]);
  expect(distances[2]).toBeGreaterThan(distances[1]);
});

test.each([-1, 1] as const)(
  'a forward push boosts the current spin without reversing it (%i)',
  (flick) => {
    const spin = createMotionSpin(draw);
    spin.steer({ ...rest, flick });
    const first = spin.advance(0.2, origin);
    spin.steer({ ...rest, forward: 6 });
    const boosted = spin.advance(0.02, origin);
    expect(flick * boosted.speed).toBeGreaterThan(flick * first.speed);
    expect(boosted.flicks).toBe(2);
    spin.touch(1, true);
    spin.steer({ ...rest, forward: 12 });
    expect(spin.advance(0.02, origin)).toMatchObject({ speed: 0, spinning: false, flicks: 2 });
  },
);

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
    const stopped = step();
    expect(stopped.az).toBe(next.az);
    expect(stopped.speed).toBe(0);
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
      expect(frame.paused).toBe(false);
      for (let i = 0; i < fps / 2 - 1; i++) {
        spin.steer(rest);
        expect(step()).toEqual(frame);
      }
      for (let i = 0; i < fps; i++) {
        spin.steer(tilt);
        expect(step()).toMatchObject({
          az: frame.az,
          el: frame.el,
          speed: 0,
          landed: destination.code,
        });
      }
      spin.steer({ ...rest, quiet: false });
      spin.steer(tilt);
      expect(step()).toEqual({ ...frame, paused: true });
      spin.steer(rest);
      step();
      spin.steer(tilt);
      const moving = step();
      expect(moving.speed).toBeGreaterThan(0);
      expect(moving.speed).toBeLessThan(0.5);
      expect(moving.verticalSpeed).toBeGreaterThan(0);
      expect(moving.landed).toBeNull();
    }
  },
);

test('vertical steering is slower and stops as soon as the phone returns to neutral', () => {
  const spin = createMotionSpin(draw);
  const step = () => spin.advance(0.02, origin);
  spin.steer({ ...rest, pitch: 1 });
  for (let i = 0; i < 20; i++) step();
  const held = step();
  spin.steer(rest);
  const stopped = step();
  expect(stopped.el).toBe(held.el);
  expect(stopped.verticalSpeed).toBe(0);
  spin.steer({ ...rest, tilt: 1 });
  for (let i = 0; i < 20; i++) step();
  expect(held.verticalSpeed).toBeCloseTo(step().speed / 2);
});

test('a touch cancels a pending launch and every finger must lift before steering resumes', () => {
  const spin = createMotionSpin(draw);
  const step = () => spin.advance(0.02, origin);
  spin.steer({ ...rest, tilt: -1 });
  const view = step();
  spin.steer({ ...rest, flick: 1 });
  spin.touch(1, true);
  spin.touch(2, true);
  spin.touch(1, false);
  spin.steer(rest);
  spin.steer({ ...rest, flick: -1 });
  expect(step()).toMatchObject({ az: view.az, el: view.el, speed: 0, spinning: false, flicks: 0 });
  spin.touch(2, false);
  spin.steer({ ...rest, tilt: -1 });
  expect(step().az).toBe(view.az);
  spin.steer(rest);
  spin.steer({ ...rest, tilt: -1 });
  expect(step().az).toBeGreaterThan(view.az);
});

test('neutral cancels momentum even when the next reading precedes the next frame', () => {
  const spin = createMotionSpin(draw);
  spin.steer({ ...rest, tilt: 1, pitch: 1 });
  const held = spin.advance(0.25, origin);
  spin.steer(rest);
  spin.steer({ ...rest, tilt: -1, pitch: -1 });
  const reversed = spin.advance(1 / 30, origin);
  expect(reversed.az).toBeGreaterThan(held.az);
  expect(reversed.el).toBeLessThan(held.el);
});

test('a sideways push spanning touch release cannot restart the globe', () => {
  const spin = createMotionSpin(draw);
  const detect = createMotionDetector();
  let time = 0;
  function sample(x: number) {
    time += 10;
    spin.steer(
      detect({ time, angle: 0, acceleration: { x, y: 0, z: 0 }, gravity: { x, y: 0, z: 9.8 } }),
    );
    return spin.advance(0.01, origin);
  }
  for (let i = 0; i < 50; i++) sample(0);
  spin.touch(1, true);
  sample(4);
  spin.touch(1, false);
  sample(4);
  expect(sample(4)).toMatchObject({ ...origin, paused: true, flicks: 0 });
  expect(sample(0).paused).toBe(false);
});

test('a tap during landing preserves the minimum pause', () => {
  const spin = createMotionSpin(draw);
  spin.steer({ ...rest, flick: 1 });
  for (let i = 0; i < 14; i++) spin.advance(0.25, origin);
  spin.touch(1, true);
  spin.touch(1, false);
  spin.steer(rest);
  spin.steer({ ...rest, tilt: 1 });
  expect(spin.advance(0.05, origin)).toMatchObject({ speed: 0, landed: destination.code });
});

test.each([14, 18])('a flick bypasses the tilt pause %i frames after launch', (frames) => {
  const spin = createMotionSpin(draw);
  spin.steer({ ...rest, flick: 1 });
  for (let i = 0; i < frames; i++) {
    spin.steer({ ...rest, tilt: 1 });
    spin.advance(0.25, origin);
  }
  const landed = spin.advance(0.01, origin);
  expect(landed.landed).toBe(destination.code);
  spin.steer({ ...rest, flick: -1, tilt: 1 });
  const next = spin.advance(0.01, origin);
  expect(next).toMatchObject({ spinning: true, paused: false, landed: null, flicks: 2 });
  expect(next.az).toBeGreaterThan(landed.az);
});

test('between frames every flick counts and the last one sets the direction', () => {
  const spin = createMotionSpin(draw);
  spin.steer({ ...rest, flick: 1 });
  spin.steer({ ...rest, flick: -1 });
  const next = spin.advance(0.15, origin);
  expect(next.flicks).toBe(2);
  expect(next.speed).toBeLessThan(0);
});

test('rapid pushes sustain the same orbit until the last spin settles', () => {
  let turn = 0;
  const spin = createMotionSpin(() => ({ ...destination, az: turn++ % 2 ? -0.01 : 0.31 }));
  for (let i = 0; i < 10; i++) {
    const before = spin.advance(0.01, origin);
    spin.steer({ ...rest, flick: 1 });
    const next = spin.advance(0.01, origin);
    expect(next.speed).toBeGreaterThan(before.speed);
    expect(next.speed).toBeLessThan(18);
    expect(next.flicks).toBe(i + 1);
    for (let j = 0; j < 18; j++) spin.advance(0.016, origin);
    expect(spin.advance(0.01, origin).el).toBeCloseTo(origin.el, 5);
  }
  for (let i = 0; i < 35; i++) spin.advance(0.1, origin);
  const end = spin.advance(0.01, origin);
  expect(end.landed).toBe(destination.code);
  expect(end.el).toBeCloseTo(destination.el);
  expect(Math.cos(end.az + 0.01)).toBeCloseTo(1);
});

test.each([0.125, 0.25, 0.5])(
  'alternating strokes follow the hand every %s s without restarting the roulette',
  (seconds) => {
    let draws = 0;
    const spin = createMotionSpin(() => {
      draws++;
      return destination;
    });
    spin.steer({ ...rest, flick: 1 });
    let frame = spin.advance(0.1, origin);
    for (let i = 0; i < 16; i++) {
      const flick = i % 2 ? 1 : -1;
      const before = frame;
      spin.steer({ ...rest, flick, continuous: true });
      frame = spin.advance(0.01, origin);
      expect(frame.speed * flick).toBeGreaterThan(0);
      for (let j = 1; j < seconds * 100; j++) frame = spin.advance(0.01, origin);
      expect(frame.paused).toBe(false);
      expect((before.az - frame.az) * flick).toBeGreaterThan(0);
      expect(Math.abs(before.az - frame.az)).toBeLessThan(Math.PI / 4);
      expect(frame.el).toBeCloseTo(before.el);
      expect(frame.landed).toBeNull();
    }
    expect(draws).toBe(1);
    for (let i = 0; i < 50; i++) {
      spin.steer(rest);
      frame = spin.advance(0.01, origin);
    }
    expect(frame).toMatchObject({ speed: 0, spinning: false, flicks: 17, paused: false });
    expect(spin.advance(0.1, origin).az).toBe(frame.az);
    spin.steer({ ...rest, flick: -1 });
    expect(spin.advance(0.01, origin).spinning).toBe(true);
    expect(draws).toBe(2);
  },
);

test('touch stops a rhythmic shake in place', () => {
  const spin = createMotionSpin(draw);
  spin.steer({ ...rest, flick: -1, continuous: true });
  const caught = spin.advance(0.1, origin);
  spin.touch(1, true);
  spin.steer({ ...rest, flick: 1, continuous: true });
  expect(spin.advance(0.1, origin)).toMatchObject({
    az: caught.az,
    el: caught.el,
    speed: 0,
    paused: true,
  });
});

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
