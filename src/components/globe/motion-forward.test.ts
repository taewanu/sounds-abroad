import { expect, test } from 'vitest';

import { createMotionDetector } from './motion-detector';

function phone(angle = 0, pitch = 90, polarity = 1, hz = 60) {
  const detect = createMotionDetector();
  const a = (angle * Math.PI) / 180;
  const p = (pitch * Math.PI) / 180;
  let time = 0;
  const turns: number[] = [];
  function read(forward: number, up = 0, side = 0, paused = false) {
    const vector = (vertical: number) => {
      const y = forward * Math.cos(p) + vertical * Math.sin(p);
      return {
        x: polarity * (side * Math.cos(a) + y * Math.sin(a)),
        y: polarity * (y * Math.cos(a) - side * Math.sin(a)),
        z: polarity * (vertical * Math.cos(p) - forward * Math.sin(p)),
      };
    };
    time += 1000 / hz;
    const r = detect({ time, angle, gravity: vector(9.8), acceleration: vector(0) }, paused);
    if (r.forward) turns.push(r.forward);
    if (r.flick) throw Error('Unexpected sideways flick');
  }
  function pulse(peak: number, ms: number) {
    for (let i = 0; i < Math.round((ms * hz) / 1000); i++)
      read(peak * Math.sin((Math.PI * (i + 0.5) * 1000) / (hz * ms)));
  }
  pulse(0, 500);
  return { read, pulse, turns };
}

test.each([30, 60, 120])('a forward push and return launch once across grips at %i Hz', (hz) => {
  for (const angle of [0, 90, 180, 270])
    for (const pitch of [0, 55, 90])
      for (const sign of [-1, 1]) {
        const { pulse, turns } = phone(angle, pitch, sign, hz);
        pulse(6, 100);
        expect(turns).toHaveLength(1);
        pulse(-6, 100);
        pulse(-4, 150);
        pulse(4, 150);
        expect(turns).toHaveLength(1);
        pulse(0, 130);
        pulse(11, 100);
        expect(turns).toHaveLength(2);
        expect(turns[1]).toBeGreaterThan(turns[0]);
      }
});

test('lifting, diagonal movement, isolated jolts and braking a pull cannot start a forward spin', () => {
  const { pulse, read, turns } = phone(90, 55);
  for (let i = 0; i < 6; i++) read(0, 8);
  pulse(0, 150);
  for (let i = 0; i < 6; i++) read(5, 0, 5);
  pulse(0, 150);
  read(12);
  read(4);
  pulse(0, 150);
  pulse(-8, 100);
  pulse(8, 100);
  expect(turns).toEqual([]);
});

test.each([
  {
    forces: [
      [-6, 4],
      [0, 6],
      [6, 4],
    ],
    count: 0,
  },
  {
    forces: [
      [6, 4],
      [-6, 8],
      [0, 6],
      [6, 4],
    ],
    count: 1,
  },
  {
    forces: [
      [6, 4],
      [-6, 8],
      [6, 8],
      [-6, 4],
    ],
    count: 2,
  },
  {
    forces: [
      [2, 5],
      [7, 6],
    ],
    count: 1,
  },
])('only an outward push after braking can launch another spin ($forces)', ({ forces, count }) => {
  const { read, turns } = phone();
  for (const [force, n] of forces) for (let i = 0; i < n; i++) read(force);
  expect(turns).toHaveLength(count);
});

test('one outlier cannot inflate the confirmed strength of a forward push', () => {
  const { read, turns } = phone();
  for (const x of [4, 5, 20, 0]) read(x);
  expect(turns).toEqual([5]);
});

function landscape(angle: number, locked: boolean, polarity: number, hz: number, start = 65) {
  const detect = createMotionDetector();
  const edge = angle === 90 ? 1 : -1;
  let time = 0;
  const turns: number[] = [];
  const read = (pitch: number, push = 0, lift = 0, side = 0, paused = false, depth = 0) => {
    const radians = (pitch * Math.PI) / 180;
    const vector = (vertical: number) => ({
      x: polarity * edge * (push + vertical * Math.sin(radians)),
      y: -polarity * edge * side,
      z: polarity * (vertical * Math.cos(radians) + depth),
    });
    time += 1000 / hz;
    const result = detect(
      { time, angle: locked ? 0 : angle, gravity: vector(9.8 + lift), acceleration: vector(lift) },
      paused,
    );
    if (result.forward) turns.push(result.forward);
    return result.flick;
  };
  read(0);
  for (let i = 0; i < hz / 2; i++) read(start);
  return { read, turns };
}

test.each([30, 60, 120])(
  'the leading long edge can start a spin as the wrist bends at %i Hz',
  (hz) => {
    for (const angle of [90, 270])
      for (const locked of [false, true])
        for (const sign of [-1, 1])
          for (const start of [30, 65, 85]) {
            const { read, turns } = landscape(angle, locked, sign, hz, start);
            const flicks = [];
            for (let i = 0; i < hz * 0.4; i++) {
              const t = (i + 0.5) / hz;
              const phase = (t * Math.PI) / 0.1;
              const pitch = start - 25 * Math.sin((t * Math.PI) / 0.4) ** 2;
              flicks.push(read(pitch, (t < 0.2 ? 6 : -6) * Math.sin(phase)));
            }
            expect(flicks.filter(Boolean)).toEqual([]);
            expect(turns).toHaveLength(1);
          }
  },
);

test.each([false, true])(
  'a wrist bend alone or a straight lift cannot trigger a spin with portrait lock %s',
  (locked) => {
    for (const lift of [0, 7]) {
      const { read, turns } = landscape(90, locked, 1, 60);
      const flicks = Array.from({ length: 12 }, (_, i) => read(65 - 2 * i, 0, lift));
      expect(flicks.filter(Boolean)).toEqual([]);
      expect(turns).toEqual([]);
    }
  },
);

test('an upward lift with a small forward component is not a snap', () => {
  const { read, turns } = phone(90, 65);
  for (let i = 0; i < 6; i++) read(2, 7);
  expect(turns).toEqual([]);
});

test('a fast return between sparse readings cannot add another spin', () => {
  const { read, turns } = landscape(90, false, 1, 30);
  for (let i = 0; i < 9; i++) {
    const phase = (i + 0.5) / 9;
    read(
      65 - 25 * Math.sin(Math.PI * phase) ** 2,
      (phase < 0.5 ? 10 : -10) * Math.sin(4 * Math.PI * phase),
    );
  }
  expect(turns).toHaveLength(1);
});

test.each([
  [4, 16, 4, -14],
  [6, 10, -10, -6],
  [12, -12, 0, 0],
  [0, 14, -14, 0],
])('a sharp bend confirms a brief outward peak across braking (%j)', (...pushes) => {
  const { read, turns } = landscape(90, false, 1, 60);
  pushes.forEach((x, i) => read(65 - 5 * i, x));
  expect(turns).toHaveLength(1);
  expect(turns[0]).toBeGreaterThanOrEqual(6);
  for (let i = 0; i < 6; i++) read(50 + i * 3, i < 3 ? -7 : 7);
  expect(turns).toHaveLength(1);
});

test.each([0, -1.8, -3])('a short backswing sets the start of the forward snap (%s)', (pull) => {
  const { read, turns } = landscape(90, false, 1, 60);
  read(68, pull);
  read(71, pull);
  read(71, 12);
  expect(turns).toEqual([]);
  read(66, -6);
  read(61);
  expect(turns).toEqual([12]);
  for (const pitch of [62, 64, 65]) read(pitch);
  expect(turns).toHaveLength(1);
});

test('each new backswing can launch a snap without pausing at neutral', () => {
  const { read, turns } = landscape(270, true, -1, 60);
  for (let count = 1; count <= 4; count++) {
    read(68, -2);
    read(71, -2);
    read(71, 14);
    read(66, -5);
    read(60, -5);
    read(62);
    read(65);
    expect(turns).toHaveLength(count);
  }
});

test('a brisk return to the original grip is not an outward snap', () => {
  const { read, turns } = landscape(270, true, -1, 60);
  read(70);
  read(75);
  read(75, 12);
  read(70, -12);
  read(65);
  expect(turns).toEqual([]);
});

test('a peak that only stops the pull cannot confirm a wrist snap', () => {
  const { read, turns } = landscape(90, false, 1, 60);
  read(68, -3);
  read(71, -3);
  read(71, 6);
  read(60);
  expect(turns).toEqual([]);
});

test('a wrist pivot can spin as the screen turns away without sliding along its edge', () => {
  const { read, turns } = landscape(90, false, 1, 60, 50);
  for (const [pitch, edge, depth] of [
    [49.6, -0.1, -8.6],
    [46.9, -0.8, -6.7],
    [42.1, -1.7, -3.3],
    [36.3, -1.9, 0.8],
  ])
    read(pitch, edge, 0, 0, false, depth);
  expect(turns).toHaveLength(1);
});

test('a bend and an impact must coincide in the outward direction', () => {
  for (const direction of [-1, 0, 1]) {
    const { read, turns } = landscape(270, true, -1, 60);
    read(65, 14);
    for (let i = 0; i < 8; i++) read(65 + direction * i);
    read(35);
    expect(turns).toEqual([]);
  }
});

test('a delayed wrist bend counts once even when braking has started', () => {
  const { read, turns } = landscape(90, false, 1, 60, 55);
  for (let i = 0; i < 10; i++) {
    const ms = 15 + (1000 * i) / 60;
    const pitch = 55 - 25 * Math.sin((Math.PI * Math.max(0, ms - 25)) / 160) ** 2;
    read(pitch, (ms < 80 ? 16 : -16) * Math.sin((Math.PI * ms) / 40));
  }
  expect(turns).toHaveLength(1);
});

test('a quiet sideways tremor between the peak and the bend preserves the snap', () => {
  const { read, turns } = landscape(270, true, -1, 60);
  read(65, 14);
  read(62, 0, 0, 0.3);
  read(54, -9);
  expect(turns).toEqual([14]);
});

test('a touch cancels a peak while waiting for the rest of a snap', () => {
  const { read, turns } = landscape(90, false, 1, 60);
  read(65, 14);
  read(57, 0, 0, 0, true);
  read(45);
  expect(turns).toEqual([]);
});

test('a touch interrupts a wrist snap before launch', () => {
  const { read, turns } = landscape(270, true, 1, 60);
  for (let i = 0; i < 6; i++) read(65 - i * 2, 6, 0, 0, i === 1);
  expect(turns).toEqual([]);
});

test('a bent wrist can add to a light push but slow steering cannot', () => {
  for (const bend of [0, 0.1, 2]) {
    const { read, turns } = landscape(270, false, -1, 60);
    for (let i = 1; i <= 6; i++) read(65 - i * bend, 2.7);
    expect(turns).toHaveLength(bend === 2 ? 1 : 0);
  }
});

test('a lateral flick stays lateral when the phone is held sideways under portrait lock', () => {
  const { read, turns } = landscape(270, true, -1, 60);
  const flicks = Array.from({ length: 6 }, () => read(65, 0, 0, -6));
  expect(flicks.filter(Boolean)).toEqual([-1]);
  expect(turns).toEqual([]);
});

test('a touch cancels an unfinished forward push', () => {
  const { read, turns } = phone();
  read(7);
  read(7, 0, 0, true);
  read(7);
  read(0);
  expect(turns).toEqual([]);
});
