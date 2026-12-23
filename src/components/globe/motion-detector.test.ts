import { expect, test } from 'vitest';

import { createMotionDetector, type MotionSample } from './motion-detector';

const rest = { ready: true, tilt: 0, pitch: 0, flick: 0, quiet: true };
const waiting = { ...rest, ready: false, quiet: false };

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
  expect(read(10, 0.4)).toEqual(rest);
  expect(read(16).tilt).toBeCloseTo(0.25);
  expect(read(0).tilt).toBeCloseTo(-0.25);
  expect(read(8)).toEqual(rest);
});

test('a steady grip calibrates when readings arrive in batches', () => {
  const { read } = phone();
  for (let i = 0; i < 40; i++) {
    read(0, 0, 0, 33);
    read(0, 0, 0, 0);
  }
  expect(read(16).tilt).toBeGreaterThan(0);
});

test.each([-1, 1])(
  'a grip settling at the edge of the calibration range starts at rest (%i)',
  (direction) => {
    const { read } = phone();
    for (let i = 0; i < 7; i++) read();
    for (let i = 1; i < 6; i++) read(direction * i * 1.2);
    expect(read(direction * 7.2)).toEqual(rest);
    expect(read(direction * 7.2)).toEqual(rest);
  },
);

test('a stationary pitch at the edge of the calibrated grip remains exactly neutral', () => {
  const detect = createMotionDetector();
  let time = 0;
  const read = (pitch: number) => {
    const angle = (pitch * Math.PI) / 180;
    time += 20;
    return detect({
      time,
      angle: 0,
      acceleration: null,
      gravity: { x: 0, y: 9.8 * Math.sin(angle), z: 9.8 * Math.cos(angle) },
    });
  };
  for (let i = 0; i < 7; i++) read(61);
  for (let i = 1; i <= 6; i++) read(61 + i * 1.2);
  expect(read(68.2)).toEqual(rest);
});

test('small oscillations around neutral do not prevent calibration', () => {
  const { read } = phone();
  for (let i = 0; i < 60; i++) read(3.3 * Math.sin((i * Math.PI) / 7));
  expect(read(0)).toEqual(rest);
  expect(read(-15).tilt).toBeLessThan(0);
});

test.each([null, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }])(
  'an invalid reading cannot redefine the original grip (%j)',
  (invalid) => {
    const detect = createMotionDetector();
    const flat = { x: 0, y: 0, z: 9.8 };
    const tilted = { x: -3, y: 0, z: 9.3 };
    const read = (time: number, gravity: MotionSample['gravity']) =>
      detect({ time, gravity, angle: 0, acceleration: null });
    for (let time = 0; time <= 400; time += 20) read(time, time % 180 === 160 ? null : flat);
    expect(read(420, tilted).tilt).toBeGreaterThan(0);
    expect(read(440, invalid)).toEqual({ ...rest, quiet: false });
    for (let time = 460; time <= 1100; time += 20)
      expect(read(time, tilted).tilt).toBeGreaterThan(0);
    expect(read(1120, flat)).toEqual(rest);
  },
);

test('an invalid reading stops steering without confirming a neutral grip', () => {
  const detect = createMotionDetector();
  const read = (time: number, x: number | null) =>
    detect({
      time,
      angle: 0,
      acceleration: null,
      gravity: x === null ? null : { x, y: 0, z: 9.8 },
    });
  for (let time = 0; time <= 400; time += 20) read(time, 0);
  expect(read(420, -1.6).tilt).toBeGreaterThan(0);
  expect(read(440, null)).toEqual({ ...rest, quiet: false });
  expect(read(460, -0.7)).toEqual(rest);
});

test('continuous rotation between a push and the return stroke cannot launch a second spin', () => {
  const { read, hold } = phone();
  hold();
  expect([0, 1, 2].map((roll) => read(roll, 7).flick).filter(Boolean)).toEqual([1]);
  for (let roll = 3; roll < 20; roll++) read(roll);
  expect([20, 19, 18].map((roll) => read(roll, -7).flick)).toEqual([0, 0, 0]);
});

test('a changed grip after a flick can steer and flick again', () => {
  const { read, hold } = phone();
  hold();
  for (let i = 0; i < 3; i++) read(0, 7);
  for (let i = 0; i < 5; i++) hold(6);
  expect(read(16).tilt).toBeGreaterThan(0);
  expect([7, 7, 7].map((a) => read(6, -a).flick).filter(Boolean)).toEqual([-1]);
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
    expect([7, 7, 7].map((a) => read(0, a).flick).filter(Boolean)).toEqual([1]);
  }
});

function calibratedPhone(angle = 0, polarity = 1) {
  const detect = createMotionDetector();
  let time = 0;
  const read = (pitch: number, roll = 0) => {
    const p = (pitch * Math.PI) / 180;
    const r = (roll * Math.PI) / 180;
    const a = (angle * Math.PI) / 180;
    const x = -Math.sin(r),
      y = Math.cos(r) * Math.sin(p);
    const scale = 9.8 * polarity;
    time += 20;
    return detect({
      time,
      angle,
      acceleration: null,
      gravity: {
        x: scale * (x * Math.cos(a) + y * Math.sin(a)),
        y: scale * (y * Math.cos(a) - x * Math.sin(a)),
        z: scale * Math.cos(r) * Math.cos(p),
      },
    });
  };
  for (let i = 0; i < 20; i++) read(55);
  return read;
}

test.each([-1, 1])('steering starts deliberately and stops closer to the grip (%i)', (sign) => {
  const read = calibratedPhone();
  const move = (roll: number, pitch: number) => read(55 + sign * pitch, sign * roll);

  expect(move(7, 10)).toEqual(rest);
  expect(move(14, 0).tilt).toBeCloseTo(sign);
  expect(move(6.5, 0).tilt).toBeCloseTo(sign / 16);
  expect(move(6, 0)).toEqual(rest);
  expect(move(6.5, 0)).toEqual(rest);
  expect(move(0, 14).pitch).toBeCloseTo(sign);
  expect(move(0, 9).pitch).toBeCloseTo(sign / 6);
  expect(move(0, 8)).toEqual(rest);
  expect(move(0, 9)).toEqual(rest);
  move(11, 12);
  expect(move(-6.5, -9)).toEqual(rest);
});

test.each([-1, 1])(
  'a held tilt steers until both axes return near the calibrated grip (%i)',
  (sign) => {
    const read = calibratedPhone();
    for (let i = 0; i < 100; i++) {
      const held = read(55 + 11 * sign, 10 * sign);
      expect(held.tilt).toBeCloseTo(sign / 2);
      expect(held.pitch).toBeCloseTo(sign / 2);
    }
    expect(read(55 + 7 * sign, 5 * sign)).toEqual(rest);
  },
);

test('a weak secondary tilt neither deflects steering nor persists after a turn', () => {
  const read = calibratedPhone();
  expect(read(69, 8).tilt).toBe(0);
  expect(read(55, 6.5)).toEqual(rest);
  expect(read(69, 10).tilt).toBeCloseTo(0.5);
  expect(read(64, 14).pitch).toBe(0);
  expect(read(64)).toEqual(rest);
});

test.each([0, 90, 180, 270])('pitch and roll are relative to the grip at %i degrees', (angle) => {
  for (const polarity of [1, -1]) {
    const read = calibratedPhone(angle, polarity);
    expect(read(56, 2)).toEqual(rest);
    expect(read(44).pitch).toBeCloseTo(-0.5);
    expect(read(66).pitch).toBeCloseTo(0.5);
    const diagonal = read(44, 10);
    expect(diagonal.pitch).toBeCloseTo(-0.5);
    expect(diagonal.tilt).toBeCloseTo(0.5);
    expect(read(55)).toEqual(rest);
  }
});

test('gravity alone steers without launching a flick', () => {
  const { hold } = phone();
  expect(hold(0, null)).toEqual(rest);
  expect(hold(30, null)).toEqual({ ...rest, tilt: 1 });
  expect(hold(-30, null)).toEqual({ ...rest, tilt: -1 });
});

test.each([60, 120])('a short sideways flick launches without changing the grip at %i Hz', (hz) => {
  for (const sign of [1, -1]) {
    const { read, hold } = phone();
    hold();
    const values = hz === 60 ? [3.46, 3.46, 0, -3.46, -3.46] : [4, 2, 0, -6, -6];
    const readings = values.map((x) => read(0, x * sign, 0, 1000 / hz));
    expect(readings.map((r) => r.flick)).toEqual([0, sign, 0, 0, 0]);
    expect(readings[1].continuous).toBeUndefined();
    expect(readings.every((r) => !r.tilt && !r.pitch)).toBe(true);
  }
});

test.each([30, 60, 120])(
  'an opposite flick after a brief rest starts a second spin at %i Hz',
  (hz) => {
    for (const sign of [1, -1]) {
      const { read, hold } = phone();
      hold();
      const turns: [number, boolean | undefined][] = [];
      const step = (x: number) => {
        const r = read(0, x, 0, 1000 / hz);
        if (r.flick) turns.push([r.flick, r.continuous]);
      };
      for (const side of [sign, -sign]) {
        for (let i = 0; i < hz / 5; i++) step(side * 6 * Math.sin((10 * Math.PI * i) / hz));
        for (let i = 0; i < Math.max(2, hz / 20); i++) step(0);
      }
      expect(turns).toEqual([
        [sign, undefined],
        [-sign, undefined],
      ]);
    }
  },
);

test('a brief tremor or an isolated impact cannot start a spin', () => {
  const { read, hold } = phone();
  for (const values of [
    [3.25, 1.8, -3.25, -1.8],
    [12, 4],
  ]) {
    hold();
    for (const x of values) expect(read(0, x, 0, 1000 / 120).flick).toBe(0);
  }
});

test('off-axis motion after a brake cannot start a reverse spin', () => {
  const { hold, read } = phone();
  hold();
  const turns = [];
  for (const [x, y] of [
    [6, 0],
    [-6, 0],
    [-5, 6],
  ]) {
    for (let i = 0; i < 6; i++) turns.push(read(0, x, y, 1000 / 60).flick);
  }
  expect(turns.filter(Boolean)).toEqual([1]);
});

test('a drop in sampling rate cannot turn a stop into a new spin', () => {
  const { hold, read } = phone();
  hold();
  const turns = [];
  for (let t = 0; t < 180;) {
    const dt = t < 25 ? 1000 / 120 : 1000 / 30;
    const x = t < 60 ? 8 * Math.sin((Math.PI * t) / 60) : -4 * Math.sin((Math.PI * (t - 60)) / 120);
    turns.push(read(0, x, 0, dt).flick);
    t += dt;
  }
  expect(turns.filter(Boolean)).toEqual([1]);
});

test('one push launches once and suppresses the stronger brake until the phone is still', () => {
  const { hold, read } = phone();
  hold();
  const sequence = [-2, -6, -7, -8, 0, 14, 15, 13, 0, -8, -9, -8];
  expect(sequence.map((x) => read(0, x).flick).filter(Boolean)).toEqual([-1]);
  expect(hold(15, null)?.flick).toBe(0);
  for (const x of [7, 8, 7]) expect(read(15, x).flick).toBe(0);
  hold();
  expect([6, 6, 6].map((x) => read(0, x).flick).filter(Boolean)).toEqual([1]);
});

test('a weak start, isolated jolt, vertical motion and diagonal noise cannot launch', () => {
  const { hold, read } = phone();
  hold();
  for (const x of [2, 3, 4, 9, 0, -7, -9, -9]) expect(read(0, x).flick).toBe(0);
  hold();
  for (const x of [0, 0, 0, 7, 7, 7]) expect(read(0, x, 8).flick).toBe(0);
});

test('separated spikes cannot count as a sustained push', () => {
  const { hold, read } = phone();
  hold();
  expect(read(0, 6).flick).toBe(0);
  expect(read(0, 6, 0, 160).flick).toBe(0);
  for (const x of [-9, -10, -10]) expect(read(0, x).flick).toBe(0);
});

test('missing readings cannot join two spikes or rearm a flick', () => {
  const { hold, read } = phone();
  hold();
  for (const x of [7, null, 7, null, -8]) expect(read(0, x).flick).toBe(0);
  hold(0, null);
  for (const x of [-9, -9, -9]) expect(read(0, x).flick).toBe(0);
});

test.each([{ time: 800 }, { time: 440, angle: 90 }, { time: 390 }])(
  'an interrupted stream discards the old grip with %j',
  (change) => {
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
  },
);

test.each([30, 60, 120])(
  'two still samples separate rapid pushes in either direction at %i Hz',
  (hz) => {
    const { read, hold } = phone();
    hold();
    const launches: number[] = [];
    const push = (x: number) => {
      const reading = read(0, x, 0, 1000 / hz);
      if (reading.flick) launches.push(reading.flick);
    };
    for (const sign of [1, 1, -1, 1]) {
      for (const strength of [5, 6, 5, 0, -8, -7, -6, 0.2, -0.2]) push(sign * strength);
    }
    expect(launches).toEqual([1, 1, -1, 1]);
  },
);

test('a missing sample breaks a partial push but preserves confirmed reversals', () => {
  const { hold, read } = phone();
  hold();
  const play = (values: (number | null)[]) => values.map((x) => read(0, x).flick).filter(Boolean);
  for (const x of [6, -6, 6, -6]) play([x, x, x, x]);
  expect(play([6, null, 6])).toEqual([]);
  expect(play([6, 6, 6, -6, -6])).toEqual([1, -1]);
});

test('only an active rhythm accepts softer, less horizontal turns across brief pauses', () => {
  const { hold, read } = phone();
  hold();
  const stroke = (x: number, y = 0) =>
    Array.from({ length: 5 }, () => read(0, x, y).flick).filter(Boolean);
  for (const x of [6, -6, 6, -6]) stroke(x);
  for (const x of [3, -3, 3, -3]) {
    read();
    read();
    expect(stroke(x, 2.8)).toEqual([Math.sign(x)]);
  }
  hold();
  expect(stroke(3)).toEqual([]);
  expect(stroke(-6, 5.6)).toEqual([]);
});

test.each(['noise', 'dropout'])(
  'a rest with sensor %s ends the rhythm before the next push',
  (kind) => {
    const { hold, read } = phone();
    hold();
    for (const x of [6, -6, 6, -6]) {
      for (let i = 0; i < 5; i++) read(0, x);
    }
    for (let i = 0; i < 8; i++) {
      if (kind === 'noise') read(0, 0, 0.7);
      else read(0, i === 3 ? null : 0);
    }
    const launches = [-6, -6, -6, -6, 6, 6].map((x) => read(0, x)).filter((r) => r.flick);
    expect(launches).toMatchObject([{ flick: -1 }]);
    expect(launches[0].continuous).toBeUndefined();
  },
);

test('a rejected launch cannot lower the threshold for later diagonal motion', () => {
  const { hold, read } = phone();
  hold();
  for (const [x, y] of [
    [0, 6],
    [-6, 0],
    [3, 3],
    [-3, -3],
    [3, 3],
  ]) {
    for (let i = 0; i < 4; i++) expect(read(0, x, y).flick).toBe(0);
  }
});

test('a sharp brake with small sensor noise still separates deliberate pushes', () => {
  const { hold, read } = phone();
  hold();
  const values = [6, 6, 6, 6, -6, -6, -6, -6, 0.5, -0.4, 6, 6, 6, 6];
  expect(values.map((x) => read(0, x).flick).filter(Boolean)).toEqual([1, 1]);
});

test('a small adjustment after braking cannot reverse the spin', () => {
  const { hold, read } = phone();
  hold();
  const launches = [];
  for (const x of [6, -6, 2.5, -2.5]) {
    for (let i = 0; i < (Math.abs(x) === 6 ? 4 : 6); i++) launches.push(read(0, x).flick);
  }
  expect(launches.filter(Boolean)).toEqual([1]);
});

test('a single quiet reading or a repeated timestamp cannot separate a push from the brake', () => {
  const { read, hold } = phone();
  hold();
  expect(read(0, 5).flick).toBe(0);
  expect(read(0, 5).flick).toBe(1);
  read();
  read(0, 0, 0, 0);
  expect([-8, -8, -8].map((x) => read(0, x).flick)).toEqual([0, 0, 0]);
});

test('steady low sensor noise eventually releases a completed push', () => {
  const { read, hold } = phone();
  hold();
  const motions = [6, 6, ...Array<number>(6).fill(0.9), -6, -6];
  expect(motions.map((x) => read(0, x).flick).filter(Boolean)).toEqual([1, -1]);
});

test.each([60, 120])(
  'a slow crossing between a push and its brake is not a release at %i Hz',
  (hz) => {
    const { read, hold } = phone();
    hold();
    const cycle = Array.from(
      { length: 24 },
      (_, i) => 4.5 * Math.sin((2 * Math.PI * (i + 0.5)) / 24),
    );
    expect(cycle.map((x) => read(0, x, 0, 1000 / hz).flick).filter(Boolean)).toEqual([1]);
  },
);

test('an off-axis impact cannot stand in for the brake', () => {
  const { read, hold } = phone();
  hold();
  expect([6, 6].map((x) => read(0, x).flick)).toEqual([0, 1]);
  read(0, 0, 5);
  read();
  read();
  expect([-6, -6].map((x) => read(0, x).flick)).toEqual([0, 0]);
});
