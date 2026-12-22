type Vector = { x: number; y: number; z: number };

export type MotionSample = {
  time: number;
  angle: number;
  gravity: Vector | null;
  acceleration: Vector | null;
};

export type MotionReading = { ready: boolean; tilt: number; flick: -1 | 0 | 1 };

const HOLD_MS = 240;
export const STALE_MS = 250;
const DEAD_ZONE = 4;
const FULL_TILT = 24;
const STILL_ACCELERATION = 1.5;
const FLICK_ACCELERATION = 5;
const PUSH_MS = 24;
const MAX_PUSH_GAP_MS = 80;
const REARM_MS = 300;

export function measuredGravity({ gravity, acceleration }: MotionSample): Vector | null {
  if (!gravity || (gravity.x === 0 && gravity.y === 0 && gravity.z === 0)) return null;
  const x = gravity.x - (acceleration?.x ?? 0);
  const y = gravity.y - (acceleration?.y ?? 0);
  const z = gravity.z - (acceleration?.z ?? 0);
  const magnitude = Math.hypot(x, y, z);
  return magnitude >= 8 && magnitude <= 12 ? { x, y, z } : null;
}

function createFlickDetector() {
  let direction: number | undefined;
  let strongSince: number | undefined;
  let quiet: { time: number; roll: number } | undefined;
  let launched = false;

  return (time: number, x: number, force: number | null, roll: number): MotionReading['flick'] => {
    let flick: MotionReading['flick'] = 0;
    if (force === null) {
      direction = 0;
      quiet = undefined;
      strongSince = undefined;
      return 0;
    }

    if (force <= STILL_ACCELERATION) {
      if (!quiet || Math.abs(roll - quiet.roll) > DEAD_ZONE) quiet = { time, roll };
      if (time - quiet.time >= REARM_MS) {
        direction = undefined;
        launched = false;
      }
    } else {
      quiet = undefined;
    }

    // Only the first sideways push can launch, even when braking is stronger.
    const sideways = Math.abs(x) >= 0.8 * force;
    if (force > STILL_ACCELERATION) {
      direction ??= sideways ? Math.sign(x) : 0;
      if (direction * x < 0) direction = 0;
    }
    if (direction && direction * x >= FLICK_ACCELERATION && sideways && !launched) {
      strongSince ??= time;
      if (time - strongSince > MAX_PUSH_GAP_MS) direction = 0;
      else if (time - strongSince >= PUSH_MS) {
        flick = x > 0 ? 1 : -1;
        launched = true;
      }
    } else {
      strongSince = undefined;
    }
    return flick;
  };
}

const waiting: MotionReading = { ready: false, tilt: 0, flick: 0 };

export function createMotionDetector(): (sample: MotionSample) => MotionReading {
  let previousTime = 0;
  let previousAngle = 0;
  let hold: { start: number; low: number; high: number; rolls: number[] } | undefined;
  let neutral = 0;
  let polarity = 1;
  let detectFlick: ReturnType<typeof createFlickDetector> | undefined;

  return (sample) => {
    const { time, angle, acceleration } = sample;
    const gravity = Number.isFinite(time) ? measuredGravity(sample) : null;
    const elapsed = time - previousTime;
    if (angle !== previousAngle || elapsed < 0 || elapsed >= STALE_MS) {
      hold = undefined;
      detectFlick = undefined;
    }
    if (!gravity) {
      if (!detectFlick) return waiting;
      detectFlick(time, 0, null, 0);
      return { ready: true, tilt: 0, flick: 0 };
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
    const roll = (-Math.atan2(x, Math.hypot(y, z)) * 180) / Math.PI;
    if (!detectFlick) {
      if (force > STILL_ACCELERATION) {
        hold = undefined;
        return waiting;
      }
      if (!hold || roll < hold.high - 2 * DEAD_ZONE || roll > hold.low + 2 * DEAD_ZONE) {
        hold = { start: time, low: roll, high: roll, rolls: [] };
      }
      hold.low = Math.min(hold.low, roll);
      hold.high = Math.max(hold.high, roll);
      hold.rolls.push(roll);
      if (time - hold.start < HOLD_MS || hold.rolls.length < 3) return waiting;

      // Infer sensor polarity from a face-up or upright grip.
      polarity = y + z < 0 ? -1 : 1;
      hold.rolls.sort((a, b) => a - b);
      const median = hold.rolls[Math.floor(hold.rolls.length / 2)];
      neutral = Math.max(hold.high - DEAD_ZONE, Math.min(hold.low + DEAD_ZONE, median));
      hold = undefined;
      detectFlick = createFlickDetector();
    }

    const delta = polarity * (roll - neutral);
    const amount = (Math.abs(delta) - DEAD_ZONE) / (FULL_TILT - DEAD_ZONE);
    const tilt = amount <= 0 ? 0 : Math.sign(delta) * Math.min(1, amount);
    const flick = detectFlick(
      time,
      polarity * (ax * cos - ay * sin),
      acceleration ? force : null,
      roll,
    );
    return { ready: true, tilt, flick };
  };
}
