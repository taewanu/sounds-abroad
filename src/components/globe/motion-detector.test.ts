import { expect, test } from 'vitest';

import { createMotionDetector, type MotionSample } from './motion-detector';

const rest = { ready: true, tilt: 0, flick: 0 };
const waiting = { ...rest, ready: false };

function phone(angle = 0, rightX = 1, rightY = 0, polarity = 1) {
  const detect = createMotionDetector();
  let time = 0;

  function read(roll = 0, push: number | null = 0, vertical = 0, dt = 20) {
    const radians = (roll * Math.PI) / 180;
    const horizontal = (push ?? 0) - 9.8 * Math.sin(radians);
    const up = vertical + 9.8 * Math.cos(radians);
    const vector = (x: number, y: number) => ({
      x: polarity * (rightX * x - rightY * y),
      y: polarity * (rightY * x + rightX * y),
      z: 0,
    });
    time += dt;
    return detect({
      time,
      angle,
      gravity: vector(horizontal, up),
      acceleration: push === null ? null : vector(push, vertical),
    });
  }

  function hold(roll = 0, push: number | null = 0) {
    return Array.from({ length: 21 }, () => read(roll, push)).at(-1);
  }

  return { read, hold };
}

test('calibration requires a steady grip and uses that grip as neutral', () => {
  const { read, hold } = phone();
  expect(hold(0, 4)).toEqual(waiting);
  for (let i = 0; i < 20; i++) expect(read(i % 2 ? -6 : 6)).toEqual(waiting);
  expect(hold(8)).toEqual(rest);
  expect(read(11, 0.4)).toEqual(rest);
  expect(read(22).tilt).toBeCloseTo(0.5);
  expect(read(-6).tilt).toBeCloseTo(-0.5);
  expect(read(8)).toEqual(rest);
});

test.each([
  [0, 1, 0],
  [90, 0, -1],
  [180, -1, 0],
  [270, 0, 1],
])('tilt and flick follow screen right at %i degrees for both polarities', (angle, x, y) => {
  for (const polarity of [1, -1]) {
    const { read, hold } = phone(angle, x, y, polarity);
    expect(hold()).toEqual(rest);
    expect(read(32).tilt).toBe(1);
    expect(read(-32).tilt).toBe(-1);
    expect(read(0, 7)).toEqual(rest);
    expect(read(0, 7)).toEqual(rest);
    expect(read(0, 7)).toEqual({ ...rest, flick: 1 });
  }
});

test('gravity alone steers without launching a flick', () => {
  const { hold } = phone();
  expect(hold(0, null)).toEqual(rest);
  expect(hold(30, null)).toEqual({ ...rest, tilt: 1 });
  expect(hold(-30, null)).toEqual({ ...rest, tilt: -1 });
});

test('one push launches once and suppresses the stronger brake until steady at neutral', () => {
  const { hold, read } = phone();
  hold();
  const sequence = [-2, -6, -7, -8, 0, 14, 15, 13, 0, -8, -9, -8];
  expect(sequence.map((x) => read(0, x).flick).filter(Boolean)).toEqual([-1]);
  expect(hold(15, null)).toEqual(rest);
  expect(hold(15)).toEqual(rest);
  for (const x of [7, 8, 7]) expect(read(15, x)).toEqual(rest);
  hold();
  expect([6, 6, 6].map((x) => read(0, x).flick)).toEqual([0, 0, 1]);
});

test('a weak start, isolated jolt, vertical motion and diagonal noise cannot launch', () => {
  const { hold, read } = phone();
  hold();
  for (const x of [2, 3, 4, 9, 0, -7, -9, -9]) expect(read(0, x)).toEqual(rest);
  hold();
  for (const x of [0, 0, 0, 7, 7, 7]) expect(read(0, x, 8)).toEqual(rest);
});

test('separated spikes cannot count as a sustained push', () => {
  const { hold, read } = phone();
  hold();
  expect(read(0, 6)).toEqual(rest);
  expect(read(0, 6, 0, 160)).toEqual(rest);
  for (const x of [-9, -10, -10]) expect(read(0, x)).toEqual(rest);
});

test('missing readings cannot join two spikes or rearm a flick', () => {
  const { hold, read } = phone();
  hold();
  for (const x of [7, null, 7, null, -8]) expect(read(0, x)).toEqual(rest);
  hold(0, null);
  for (const x of [-9, -9, -9]) expect(read(0, x)).toEqual(rest);
});

test.each([
  { time: 800 },
  { time: 440, angle: 90 },
  { time: 440, gravity: null },
  { time: 440, gravity: { x: 0, y: 0, z: 0 } },
  { time: 440, gravity: { x: 0, y: 0, z: 1 } },
  { time: 400 },
])('an interrupted stream discards the old grip with %j', (change) => {
  const detect = createMotionDetector();
  const sample: MotionSample = {
    time: 0,
    angle: 0,
    gravity: { x: 0, y: 0, z: -9.8 },
    acceleration: null,
  };
  for (let time = 0; time <= 400; time += 100) detect({ ...sample, time });
  expect(detect({ ...sample, time: 420, gravity: { x: 5, y: 0, z: -9 } }).tilt).toBe(1);
  expect(detect({ ...sample, ...change })).toEqual(waiting);
});
