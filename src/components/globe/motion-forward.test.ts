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

test('a touch cancels an unfinished forward push', () => {
  const { read, turns } = phone();
  read(7);
  read(7, 0, 0, true);
  read(7);
  read(0);
  expect(turns).toEqual([]);
});
