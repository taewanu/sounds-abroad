import { expect, test } from 'vitest';

import { createMotionDetector, type MotionReading } from './motion-detector';

function replay(hz: number, push: (ms: number) => number, crossAxis = 0.66, duration = 1000) {
  const detect = createMotionDetector();
  const flicks: number[] = [];
  for (let i = -hz / 2; i <= (duration * hz) / 1000; i++) {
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

test.each([30, 60, 120])(
  'opposite flicks reverse the spin during each push without a pause at %i Hz',
  (hz) => {
    for (const sign of [1, -1]) {
      for (const phase of [0, 0.25, 0.5, 0.75]) {
        const detect = createMotionDetector();
        const turns = [];
        for (let i = -hz / 2; i < hz; i++) {
          const t = ((i + phase) * 1000) / hz;
          const cycle = Math.floor(t / 200);
          const x =
            t < 0 ? 0 : sign * (cycle % 2 ? -1 : 1) * 6 * Math.sin(((t % 200) * Math.PI) / 100);
          const r = detect({
            time: t + 500,
            angle: 0,
            gravity: { x, y: 9.8, z: 0 },
            acceleration: { x, y: 0, z: 0 },
          });
          if (r.flick) turns.push({ time: t, ...r });
        }
        expect(turns.map((turn) => turn.flick)).toEqual([sign, -sign, sign, -sign, sign]);
        for (const [index, turn] of turns.entries()) {
          expect(turn.time).toBeGreaterThanOrEqual(index * 200);
          expect(turn.time).toBeLessThan(index * 200 + 100);
          expect(turn.continuous).toBeUndefined();
        }
      }
    }
  },
);

test('a sustained reverse push can begin without a dip in braking force', () => {
  const turns = replay(60, (t) => (t < 0 || t >= 400 ? 0 : t < 100 || t >= 300 ? 6 : -6), 0);
  expect(turns).toEqual([1, -1]);
});

test.each([
  [-3, -3, -3, -3, -3, -3, -3, -3, -3, -3, -3, -3],
  [-12, -12, -12],
  [-6, -6, -1, -6, -6, -5.5, -5.5],
])('braking to rest cannot launch a reverse spin (%j)', (...brake) => {
  const turns = replay(
    60,
    (t) => (t < 0 ? 0 : t < 100 ? 6 : (brake[Math.round((t * 60) / 1000) - 6] ?? 0)),
    0,
  );
  expect(turns).toEqual([1]);
});

test('a stronger reverse flick can stop without spinning back', () => {
  const turns = replay(
    60,
    (t) => pulse(t, 100, 6) - pulse(t - 100, 180, 10) + pulse(t - 280, 150, 8),
    0,
  );
  expect(turns).toEqual([1, -1]);
});

test('braking also cancels acceleration before launch confirmation', () => {
  const turns = replay(60, (t) => (t < 0 ? 0 : t < 100 ? 2 : t < 165 ? 4 : t < 282 ? -4 : 0), 0);
  expect(turns).toEqual([1]);
});

function shake(hz: number, rates: number[], phase: number, peak: number) {
  const detect = createMotionDetector();
  let time = 0;
  const launches: Pick<MotionReading, 'flick' | 'continuous'>[] = [];
  const read = (x: number) => {
    time += 1000 / hz;
    const { flick, continuous } = detect({
      time,
      angle: 0,
      gravity: { x, y: 9.8, z: 0 },
      acceleration: { x, y: 0, z: 0 },
    });
    if (flick) launches.push({ flick, continuous });
  };
  for (let i = 0; i < hz / 2; i++) read(0);
  let offset = phase;
  for (const rate of rates) {
    for (; offset < hz / rate; offset++) {
      read(peak * Math.sin((2 * Math.PI * rate * offset) / hz));
    }
    offset -= hz / rate;
  }
  return launches;
}

test.each([
  [5, 0.5, 8],
  [3.5, 0.375, 4],
])('undersampling cannot turn the brake into a standalone flick at %i Hz', (rate, phase, peak) => {
  const launches = shake(30, Array<number>(8).fill(rate), phase, peak);
  expect(launches.filter((x) => !x.continuous).map((x) => x.flick)).not.toContain(-1);
});

test.each([30, 60, 120])('continuous shakes follow each reversal at %i Hz', (hz) => {
  const runs = [1, 1.25, 2.5, 3, 3.5, 4].map((rate) => Array<number>(8).fill(rate));
  runs.push([1, 1.25, 1.5, 2, 3, 4, 3, 2, 1.5, 1.25, 1]);
  for (const rates of runs) {
    for (const phase of [0, 0.25, 0.5, 0.75]) {
      const sign = phase < 0.5 ? 1 : -1;
      const launches = shake(hz, rates, phase, sign * 6);
      expect(launches[0]).toEqual({ flick: sign });
      expect(launches.slice(1)).toEqual(
        Array.from({ length: 2 * rates.length - 3 }, (_, i) => ({
          flick: i % 2 ? sign : -sign,
          continuous: true,
        })),
      );
    }
  }
});

test.each([30, 60])('a sharp brake and a weak tail cannot start a reversal at %i Hz', (hz) => {
  const values =
    hz === 30 ? [6, 6, -8, -8, 5, 5, -12, -2] : [6, 6, 6, 6, -6, -6, -6, -6, 7, 7, -12, -2];
  expect(replay(hz, (ms) => (ms < 0 ? 0 : (values[Math.round((ms * hz) / 1000)] ?? 0)), 0)).toEqual(
    [1],
  );
});

test('sparse peaks can take over after a push, brake and rebound', () => {
  const values = [6, 6, -8, -8, 5, 5, ...Array<number[]>(5).fill([-8, 0, 8, 0]).flat()];
  const turns = replay(30, (ms) => (ms < 0 ? 0 : (values[Math.round((ms * 30) / 1000)] ?? 0)), 0);
  expect(turns).toEqual([1, -1, 1, -1, 1, -1, 1, -1, 1]);
});

test('alternating peaks between sparse samples can sustain turns but cannot start a long spin', () => {
  const launches = shake(30, Array<number>(8).fill(7.5), 0, 8);
  expect(launches).toEqual(
    Array.from({ length: 13 }, (_, i) => ({ flick: i % 2 ? 1 : -1, continuous: true })),
  );
});

test.each([60, 120])('fast starts and changes of pace keep reversing at %i Hz', (hz) => {
  for (const rates of [Array<number>(10).fill(8), [2, 3, 5, 6, 8, 7, 5, 8, 6, 3]]) {
    for (const phase of [0, 0.25, 0.5, 0.75]) {
      expect(shake(hz, rates, phase, 8).map((r) => r.flick)).toEqual(
        Array.from({ length: 18 }, (_, i) => (i % 2 ? -1 : 1)),
      );
    }
  }
});

test.each([60, 120])('uneven strokes keep reversing as the wrist turns at %i Hz', (hz) => {
  const detect = createMotionDetector();
  const turns = [];
  let time = 0;
  const strokes = [
    [250, 6, 0],
    [250, -6, 1.1],
    [180, 6, 0],
    [180, -6, 0],
    [90, 9, 0.8],
    [100, -5, 1.1],
    [65, 12, 0.3],
    [85, -7, 0.7],
    [75, 8, 1.15],
    [115, -4, 0.5],
    [70, 11, 0.8],
    [80, -9, 0.3],
  ];
  let offset = 0;
  for (const [width, peak, skew] of [[500, 0, 0], ...strokes]) {
    for (; offset < width; offset += 1000 / hz) {
      const x = pulse(offset, width, peak);
      const y = x * skew;
      const { flick } = detect({
        time,
        angle: 0,
        gravity: { x, y: y + 9.8, z: 0 },
        acceleration: { x, y, z: 0 },
      });
      if (flick) turns.push(flick);
      time += 1000 / hz;
    }
    offset -= width;
  }
  expect(turns).toEqual([1, -1, 1, -1, 1, -1, 1, -1, 1, -1]);
});

test.each([30, 60, 120])(
  'a softer return counts from the first cycle in either direction at %i Hz',
  (hz) => {
    for (const sign of [-1, 1]) {
      const flicks = replay(
        hz,
        (ms) => {
          if (ms < 0) return 0;
          const t = ms % 450;
          return sign * (pulse(t, 150, 6) - pulse(t - 150, 300, 3));
        },
        0,
        2700,
      );
      expect(flicks).toEqual([
        sign,
        ...Array.from({ length: 9 }, (_, i) => (i % 2 ? sign : -sign)),
      ]);
    }
  },
);

test.each([30, 60, 120])('each round trip reverses before a brief rest at %i Hz', (hz) => {
  const flicks = replay(
    hz,
    (ms) => {
      if (ms < 0) return 0;
      const t = ms % 440;
      if (t >= 400) return 0;
      return t < 100 || t >= 300 ? 6 : -6;
    },
    0,
    2630,
  );
  expect(flicks).toEqual([1, -1, 1, -1, 1, -1, 1, -1, 1, -1, 1, -1]);
});

test.each([30, 60, 120])('short rests at both ends preserve alternating motion at %i Hz', (hz) => {
  const flicks = replay(
    hz,
    (ms) => {
      if (ms < 0) return 0;
      const t = ms % 480;
      return pulse(t, 200, 6) - pulse(t - 240, 200, 6);
    },
    0,
    2880,
  );
  expect(flicks).toEqual([1, -1, 1, -1, 1, -1, 1, -1, 1, -1]);
});

test.each([30, 60, 120])('lighter reversals sustain an established rhythm at %i Hz', (hz) => {
  const flicks = replay(
    hz,
    (ms) => {
      if (ms < 0) return 0;
      const peak = ms < 1000 ? 6 : 2.9;
      return peak * Math.sin((Math.PI * ms) / 250);
    },
    0,
    4000,
  );
  expect(flicks).toEqual([1, ...Array.from({ length: 13 }, (_, i) => (i % 2 ? 1 : -1))]);
});

test('a pause separates standalone flicks from a run of alternating strokes', () => {
  const launches = replay(
    60,
    (ms) => {
      if (ms < 0) return 0;
      if (ms < 600) {
        const t = ms % 300;
        return pulse(t, 100, 6) - pulse(t - 100, 100, 6);
      }
      if (ms < 1100) return -6 * Math.sin((2 * Math.PI * (ms - 600)) / 250);
      return pulse(ms - 1200, 100, 6) - pulse(ms - 1300, 100, 6);
    },
    0,
    1500,
  );
  expect(launches).toEqual([1, 1, -1, 1, 1]);
});
