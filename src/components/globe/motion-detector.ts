type Vector = { x: number; y: number; z: number };

export type MotionSample = {
  time: number;
  angle: number;
  gravity: Vector | null;
  acceleration: Vector | null;
};

export type MotionReading = {
  ready: boolean;
  tilt: number;
  pitch: number;
  flick: -1 | 0 | 1;
  quiet: boolean;
};

const HOLD_MS = 240;
export const STALE_MS = 250;
const DEAD_ZONE = 4;
const FULL_TILT = 14;
const MIN_SECONDARY_RATIO = 0.4;
const STILL_ACCELERATION = 1.5;
const FLICK_ACCELERATION = 3.5;
const PUSH_MS = 16;
const MAX_PUSH_GAP_MS = 80;
const MIN_STROKE_MS = 60;
const MAX_STROKE_MS = 300;
const RELEASE_ACCELERATION = 0.6;
const RELEASE_DEGREES_PER_SECOND = 20;

export function measuredGravity({ gravity, acceleration }: MotionSample): Vector | null {
  if (!gravity || (gravity.x === 0 && gravity.y === 0 && gravity.z === 0)) return null;
  const x = gravity.x - (acceleration?.x ?? 0);
  const y = gravity.y - (acceleration?.y ?? 0);
  const z = gravity.z - (acceleration?.z ?? 0);
  const magnitude = Math.hypot(x, y, z);
  return magnitude >= 8 && magnitude <= 12 ? { x, y, z } : null;
}

function createFlickDetector() {
  let direction: -1 | 1 | undefined;
  let blocked = false;
  let stroke: { sign: number; time: number; braked: boolean } | undefined;
  let push: { sign: number; time: number; strength: number } | undefined;
  let quiet: { time: number; roll: number; pitch: number; force: number } | undefined;
  let offAxisSince: number | undefined;

  return (
    time: number,
    x: number,
    force: number | null,
    roll: number,
    pitch: number,
  ): MotionReading['flick'] => {
    if (force === null) {
      direction = undefined;
      stroke = undefined;
      blocked = true;
      quiet = undefined;
      push = undefined;
      return 0;
    }

    if (force <= STILL_ACCELERATION) {
      push = undefined;
      offAxisSince = undefined;
      if (
        !quiet ||
        time <= quiet.time ||
        Math.hypot(roll - quiet.roll, pitch - quiet.pitch) >
          (RELEASE_DEGREES_PER_SECOND * (time - quiet.time)) / 1000
      ) {
        quiet = { time, roll, pitch, force };
        return 0;
      }
      // Before braking, the push itself can pass through two quiet samples.
      const braked =
        blocked &&
        direction !== undefined &&
        (stroke?.sign !== direction || time - quiet.time >= 2 * PUSH_MS);
      if (
        (braked && Math.max(force, quiet.force) <= RELEASE_ACCELERATION) ||
        time - quiet.time >= MAX_PUSH_GAP_MS
      ) {
        direction = undefined;
        blocked = false;
        stroke = undefined;
      }
      quiet.force = force;
      return 0;
    }

    quiet = undefined;
    const strength = Math.abs(x);
    if (strength < 0.75 * force) {
      push = undefined;
      offAxisSince ??= time;
      if (!stroke && (force >= FLICK_ACCELERATION || time - offAxisSince >= 50)) blocked = true;
      return 0;
    }

    offAxisSince = undefined;
    const sign = x > 0 ? 1 : -1;
    direction ??= sign;
    if (direction !== sign) blocked = true;
    if (push && push.sign !== sign) push = undefined;
    const minimum = push ? Math.max(2.5, push.strength / 2) : FLICK_ACCELERATION;
    if (stroke?.sign === sign || strength < minimum) {
      push = undefined;
      return 0;
    }

    // A sudden spike needs another reading to distinguish it from a single jolt.
    if (!push || strength > 2 * push.strength) push = { sign, time, strength };
    const duration = time - push.time;
    if (duration < PUSH_MS) return 0;
    if (duration > MAX_PUSH_GAP_MS) {
      blocked = true;
      return 0;
    }
    push = undefined;
    if (!stroke) {
      stroke = { sign, time, braked: sign !== direction };
      return blocked ? 0 : direction;
    }

    // A third stroke can be the return. Only a second brake proves another cycle.
    const gap = time - stroke.time;
    const repeating = stroke.braked && gap >= MIN_STROKE_MS && gap <= MAX_STROKE_MS;
    const braking = sign !== direction;
    stroke = { sign, time, braked: braking || repeating };
    return braking && repeating ? direction : 0;
  };
}

const waiting: MotionReading = { ready: false, quiet: false, tilt: 0, pitch: 0, flick: 0 };

function calibrate(values: number[], start: number, stop: number) {
  values.sort((a, b) => a - b);
  const low = values[0],
    high = values[values.length - 1];
  const radius = Math.max(2.5, (high - low) / 2);
  const median = values[Math.floor(values.length / 2)];
  const centre = Math.max(high - radius, Math.min(low + radius, median));
  return (degrees: number, previous: number) => {
    const delta = degrees - centre;
    const threshold = delta * previous > 0 ? stop : start;
    const distance = Math.abs(delta);
    if (distance <= threshold + 1e-9) return 0;
    return Math.sign(delta) * Math.min(1, (distance - stop) / (FULL_TILT - stop));
  };
}

function steady(values: number[]) {
  return Math.max(...values) - Math.min(...values) <= 2 * DEAD_ZONE;
}

export function createMotionDetector(): (sample: MotionSample) => MotionReading {
  let previousTime = 0;
  let previousAngle = 0;
  let hold: { start: number; rolls: number[]; pitches: number[] } | undefined;
  let polarity = 1;
  let grip:
    | {
        tilt: number;
        pitch: number;
        horizontal: ReturnType<typeof calibrate>;
        vertical: ReturnType<typeof calibrate>;
        flick: ReturnType<typeof createFlickDetector>;
      }
    | undefined;

  return (sample) => {
    const { time, angle, acceleration } = sample;
    const gravity = Number.isFinite(time) ? measuredGravity(sample) : null;
    const elapsed = time - previousTime;
    if (angle !== previousAngle || elapsed < 0 || elapsed >= STALE_MS) {
      hold = undefined;
      grip = undefined;
    }
    if (!gravity) {
      if (!grip) return waiting;
      grip.flick(time, 0, null, 0, 0);
      grip.tilt = grip.pitch = 0;
      return { ready: true, tilt: 0, pitch: 0, flick: 0, quiet: false };
    }
    previousTime = time;
    previousAngle = angle;

    const radians = (angle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const ax = acceleration?.x ?? 0;
    const ay = acceleration?.y ?? 0;
    const az = acceleration?.z ?? 0;
    const force = Math.hypot(ax, ay, az);
    const x = gravity.x * cos - gravity.y * sin;
    const y = gravity.y * cos + gravity.x * sin;
    const z = gravity.z;
    if (!grip && !hold) polarity = y + z < 0 ? -1 : 1;
    const roll = (-Math.atan2(polarity * x, Math.hypot(y, z)) * 180) / Math.PI;
    const pitch = (Math.atan2(polarity * y, polarity * z) * 180) / Math.PI;
    if (!grip) {
      if (force > STILL_ACCELERATION) {
        hold = undefined;
        return waiting;
      }
      hold ??= { start: time, rolls: [], pitches: [] };
      hold.rolls.push(roll);
      hold.pitches.push(pitch);
      if (!steady(hold.rolls) || !steady(hold.pitches)) {
        hold = { start: time, rolls: [roll], pitches: [pitch] };
        return waiting;
      }
      if (time - hold.start < HOLD_MS || hold.rolls.length < 3) return waiting;
      grip = {
        tilt: 0,
        pitch: 0,
        horizontal: calibrate(hold.rolls, 7, 6),
        vertical: calibrate(hold.pitches, 10, 8),
        flick: createFlickDetector(),
      };
      hold = undefined;
    }
    const flick = grip.flick(
      time,
      polarity * (ax * cos - ay * sin),
      acceleration ? force : null,
      roll,
      pitch,
    );
    grip.tilt = grip.horizontal(roll, grip.tilt);
    grip.pitch = grip.vertical(pitch, grip.pitch);
    if (Math.abs(grip.tilt) < MIN_SECONDARY_RATIO * Math.abs(grip.pitch)) grip.tilt = 0;
    else if (Math.abs(grip.pitch) < MIN_SECONDARY_RATIO * Math.abs(grip.tilt)) grip.pitch = 0;
    return {
      ready: true,
      tilt: grip.tilt,
      pitch: grip.pitch,
      flick,
      quiet: force <= STILL_ACCELERATION,
    };
  };
}
