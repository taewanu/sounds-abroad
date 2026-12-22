import { expect, test } from 'vitest';

import { createMotionDetector } from './motion-detector';

function replay(hz: number, push: (ms: number) => number, crossAxis = 0.66) {
  const detect = createMotionDetector();
  const flicks: number[] = [];
  for (let i = -hz / 2; i <= hz; i++) {
    const ms = (i * 1000) / hz;
    const twitch = ms < 0 && ms >= -40;
    const x = twitch ? -0.9 : push(ms);
    const y = twitch ? 2.2 : Math.abs(x) * crossAxis;
    const roll = 0.12 * Math.max(0, 1 - Math.abs(ms - 120) / 120);
    const reading = detect({
      time: ms + 500,
      angle: 0,
      gravity: { x: x - 9.8 * Math.sin(roll), y: y + 9.8 * Math.cos(roll), z: 0 },
      acceleration: { x, y, z: 0 },
    });
    if (reading.flick) flicks.push(reading.flick);
  }
  return flicks;
}

test.each(['diagonal', 'pitch'])(
  'a return stroke after continuous %s motion is not a new flick',
  (kind) => {
    const detect = createMotionDetector();
    let time = 0;
    const read = (x = 0, y = 0, pitch = 55) => {
      time += 20;
      const angle = (pitch * Math.PI) / 180;
      return detect({
        time,
        angle: 0,
        gravity: { x, y: y + 9.8 * Math.sin(angle), z: 9.8 * Math.cos(angle) },
        acceleration: { x, y, z: 0 },
      }).flick;
    };
    for (let i = 0; i < 20; i++) read();
    const start =
      kind === 'diagonal'
        ? Array.from({ length: 6 }, () => read(2, 2))
        : [6, 6, 6].map((x) => read(x));
    expect(start.filter(Boolean)).toEqual(kind === 'diagonal' ? [] : [1]);
    if (kind === 'pitch') for (let i = 1; i <= 17; i++) read(0, 0, 55 + i);
    expect([0, 1, 2].map((i) => read(-4, 0, kind === 'pitch' ? 72 - i : 55))).toEqual([0, 0, 0]);
  },
);

function pulse(ms: number, width: number, peak: number) {
  return ms > 0 && ms < width ? peak * Math.sin((Math.PI * ms) / width) : 0;
}

test.each([30, 60, 120])('a lateral push survives a small off-axis twitch at %i Hz', (hz) => {
  for (const sign of [-1, 1]) {
    const flicks = replay(
      hz,
      (ms) => sign * (pulse(ms, 100, 4.5) - pulse(ms - 100, 75, 8) + pulse(ms - 175, 85, 4.7)),
    );
    expect(flicks).toEqual([sign]);
  }
});

test('a fading push can confirm a flick between slower samples', () => {
  expect(replay(30, (ms) => (ms === 0 ? 4.5 : ms > 0 && ms < 40 ? 2.9 : 0))).toEqual([1]);
});

test.each([60, 120])('a brief sideways peak launches before braking at %i Hz', (hz) => {
  expect(replay(hz, (ms) => pulse(ms, 70, 6) - pulse(ms - 70, 75, 8))).toEqual([1]);
});

test.each([30, 60, 120])(
  'weak pushes, single jolts and diagonal shakes do not launch at %i Hz',
  (hz) => {
    expect(replay(hz, (ms) => pulse(ms, 130, 3) - pulse(ms - 130, 100, 8))).toEqual([]);
    expect(replay(hz, (ms) => (ms === 0 ? 12 : 0) - pulse(ms - 80, 100, 8))).toEqual([]);
    expect(replay(hz, (ms) => pulse(ms, 100, 7), 1)).toEqual([]);
  },
);

test.each([30, 60, 120])(
  'a push after a short release can reverse the previous flick at %i Hz',
  (hz) => {
    const flicks = replay(
      hz,
      (ms) =>
        pulse(ms, 100, 5) -
        pulse(ms - 100, 75, 8) +
        pulse(ms - 175, 85, 4.7) -
        pulse(ms - 333, 100, 5),
    );
    expect(flicks).toEqual([1, -1]);
  },
);

function shake(hz: number, rate: number, phase: number, peak: number) {
  const detect = createMotionDetector();
  let time = 0;
  const launches: number[] = [];
  const read = (x: number) => {
    time += 1000 / hz;
    const { flick } = detect({
      time,
      angle: 0,
      gravity: { x, y: 9.8, z: 0 },
      acceleration: { x, y: 0, z: 0 },
    });
    if (flick) launches.push(flick);
  };
  for (let i = 0; i < hz / 2; i++) read(0);
  for (let i = 0; i + phase < (8 * hz) / rate; i++) {
    read(peak * Math.sin((2 * Math.PI * rate * (i + phase)) / hz));
  }
  return launches;
}

test.each([
  [5, 0.5, 8],
  [3.5, 0.375, 4],
])('undersampled shakes cannot reverse the first direction at %i Hz', (rate, phase, peak) => {
  const launches = shake(30, rate, phase, peak);
  expect(launches).not.toContain(-1);
});

test.each([30, 60, 120])('continuous shakes keep the first direction at %i Hz', (hz) => {
  for (const rate of [2.5, 3, 3.5, 4]) {
    for (const phase of [0, 0.25, 0.5, 0.75]) {
      const sign = phase < 0.5 ? 1 : -1;
      const launches = shake(hz, rate, phase, sign * 6);
      expect(launches).toEqual(Array<number>(8).fill(sign));
    }
  }
});

test('separated strokes can run into continuous shaking without losing the next cycle', () => {
  const launches = replay(
    60,
    (ms) => {
      if (ms < 0) return 0;
      if (ms < 500) {
        const t = ms % 250;
        return pulse(t, 100, 6) - pulse(t - 100, 100, 6);
      }
      return -6 * Math.sin((2 * Math.PI * (ms - 500)) / 250);
    },
    0,
  );
  expect(launches).toEqual([1, 1, -1, -1]);
});
