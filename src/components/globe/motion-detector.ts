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
  continuous?: boolean;
  forward?: number;
  quiet: boolean;
};

const HOLD_MS = 240;
export const STALE_MS = 250;
const DEAD_ZONE = 4;
const GRIP_RADIUS = 2.5;
const FULL_TILT = 14;
const MIN_SECONDARY_RATIO = 0.4;
const STILL_ACCELERATION = 1.5;
const FLICK_ACCELERATION = 3.5;
const LAUNCH_PEAK = 3.2;
const LAUNCH_AVERAGE = 3;
const LAUNCH_LATERAL_RATIO = 0.75;
const LAUNCH_MS = 8;
const PUSH_MS = 16;
const MAX_PUSH_GAP_MS = 80;
const MIN_STROKE_MS = 2 * PUSH_MS;
export const MAX_STROKE_MS = 600;
const RHYTHM_STROKES = 4;
const MAX_PEAK_GAP_MS = 110;
const RELEASE_JERK = 18;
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

const noFlick = { flick: 0 } as const;

const REVERSAL_WINDOW_MS = 400;
const MIN_BRAKING_MS = 50;
const MIN_REVERSE_SPEED = 0.08;
const MIN_WRIST_SPEED = 0.02;

function trackImpulse(start: number, speed = 0, peak = 0, previousSpeed = 0) {
  let brakeStart: number | undefined;
  let brakePeak = 0;
  let opposite = 0;
  let braking = 0;

  return (time: number, interval: number, acceleration: number) => {
    if (time - start > REVERSAL_WINDOW_MS) return;
    const seconds = interval / 1000;
    if (acceleration > 0) {
      speed += acceleration * seconds;
      peak = Math.max(peak, acceleration);
      return;
    }

    brakeStart ??= time;
    brakePeak = Math.max(brakePeak, -acceleration);
    opposite -= acceleration * seconds;
    // A hard stop can spike above the launch peak without pushing the phone back.
    braking += Math.min(-acceleration, peak) * seconds;
    // A continuous reversal spends part of its impulse braking the preceding flick.
    const launchSpeed = Math.max(speed - previousSpeed, speed / 2);
    if (
      brakePeak >= LAUNCH_PEAK &&
      time - brakeStart >= MIN_BRAKING_MS &&
      braking - launchSpeed >= Math.max(MIN_REVERSE_SPEED, launchSpeed * 0.6)
    ) {
      return { opposite, brakePeak, launchSpeed };
    }
  };
}

function gripAngle(angle: number, { x, y, z }: Vector) {
  // Portrait lock can leave the long edge pointing up while the screen angle stays at zero.
  if (angle % 180 === 0 && Math.abs(x) > Math.max(3.5, 1.7 * Math.abs(y)) && Math.abs(z) > 0.5)
    return x * z > 0 ? 90 : 270;
  return angle;
}

function createForwardDetector() {
  let armed = true;
  let returning = false;
  let quietSince: number | undefined;
  let speed = 0;
  let previousPitch: number | undefined;
  let restingPitch: number | undefined;
  let wrist: { start: number; pitch: number; peak: number } | undefined;
  let push: { start: number; last: number; peak: number; pitch?: number } | undefined;

  function launch(peak: number) {
    wrist = push = undefined;
    armed = false;
    returning = true;
    return peak;
  }

  return (
    time: number,
    dt: number,
    away: number,
    force: number | null,
    pitch?: number,
    horizontal = away,
  ) => {
    if (force === null || dt > MAX_PUSH_GAP_MS) {
      speed = 0;
      armed = returning = false;
      quietSince = previousPitch = restingPitch = undefined;
      push = wrist = undefined;
      return;
    }
    if (dt <= 0) return;

    if (
      returning &&
      restingPitch !== undefined &&
      previousPitch !== undefined &&
      pitch !== undefined &&
      previousPitch <= restingPitch &&
      pitch > restingPitch &&
      away < 0
    ) {
      returning = false;
      speed = 0;
      armed = true;
    }
    const nextSpeed = speed + (away * dt) / 1000;
    const pitchMoving =
      pitch !== undefined &&
      previousPitch !== undefined &&
      Math.abs(pitch - previousPitch) * 1000 > RELEASE_DEGREES_PER_SECOND * dt;

    // A short acceleration peak can end before the wrist finishes turning.
    if (pitch === undefined || (wrist && time - wrist.start > MAX_PUSH_GAP_MS)) wrist = undefined;
    if (
      pitch !== undefined &&
      armed &&
      nextSpeed > MIN_WRIST_SPEED &&
      force >= LAUNCH_PEAK &&
      horizontal >= 0.08 * force &&
      away >= 0.4 * force
    ) {
      wrist ??= {
        start: time,
        pitch: Math.max(push?.pitch ?? pitch, previousPitch ?? pitch, pitch),
        peak: force,
      };
      wrist.peak = Math.max(wrist.peak, force);
    }
    previousPitch = pitch;

    if (force <= STILL_ACCELERATION) {
      if (pitchMoving || quietSince === undefined) quietSince = time;
      restingPitch ??= pitch;
      // A phone coasting back toward the user can register zero acceleration.
      const rest = speed < -MIN_REVERSE_SPEED ? STALE_MS : MAX_PUSH_GAP_MS;
      if (time - quietSince >= rest) {
        restingPitch = pitch;
        returning = false;
        armed = true;
        speed = 0;
      }
    } else if (Math.abs(away) < 0.8 * force) {
      speed = 0;
      armed = false;
      push = undefined;
      quietSince = undefined;
    } else {
      quietSince = undefined;
      speed = nextSpeed;
      if (speed < -MIN_REVERSE_SPEED) armed = true;
    }

    if (
      wrist &&
      pitch !== undefined &&
      (restingPitch === undefined || pitch < restingPitch - GRIP_RADIUS) &&
      time - wrist.start >= LAUNCH_MS &&
      wrist.pitch - pitch >= Math.max(8, 0.16 * (time - wrist.start))
    ) {
      return launch(wrist.peak);
    }

    if (!armed) return;
    if (away <= STILL_ACCELERATION) {
      push = undefined;
      return;
    }

    if (!push || time - push.start > MAX_PUSH_GAP_MS) {
      push = { start: time, last: away, peak: 0, pitch };
      return;
    }
    const elapsed = time - push.start;
    const previous = push.last;
    push.last = away;
    if (elapsed < LAUNCH_MS) return;
    const high = Math.max(previous, away);
    const comparable = Math.min(previous, away) * 2.1 >= high;
    const snap =
      pitch !== undefined &&
      push.pitch !== undefined &&
      push.pitch - pitch >= Math.max(3, 0.075 * elapsed) &&
      Math.min(previous, away) >= 2.4;
    if (comparable && (snap || (high >= LAUNCH_PEAK && (previous + away) / 2 >= LAUNCH_AVERAGE)))
      push.peak = Math.max(push.peak, high);
    if (pitch !== undefined && restingPitch !== undefined && pitch > restingPitch + GRIP_RADIUS)
      return;
    // A steep grip can start almost vertically before the wrist turns the edge away.
    if (horizontal < (snap ? 0.08 : 0.6) * force) return;
    const oneSample = (push.peak * dt) / 1000;
    if (
      !push.peak ||
      speed < Math.max(0.1, oneSample) ||
      (comparable && away > previous && elapsed + dt < 45)
    )
      return;
    return launch(push.peak);
  };
}

function createFlickDetector(lastForceTime: number) {
  let direction: -1 | 1 | undefined;
  let impulse: ReturnType<typeof trackImpulse> | undefined;
  let previousInterval = 0;
  let blocked = false;
  let stroke: { sign: number; time: number; count: number; launched: boolean } | undefined;
  let push: { sign: number; time: number; strength: number } | undefined;
  let previousX = 0;
  let peak: { sign: number; time: number; count: number } | undefined;
  let quiet:
    | {
        time: number;
        roll: number;
        pitch: number;
        force: number;
        x: number;
        abrupt: boolean;
        rested: boolean;
      }
    | undefined;
  let offAxisSince: number | undefined;

  function release() {
    impulse = undefined;
    direction = undefined;
    blocked = false;
    stroke = undefined;
    peak = undefined;
  }

  return (
    time: number,
    x: number,
    force: number | null,
    roll: number,
    pitch: number,
  ): Pick<MotionReading, 'flick' | 'continuous'> => {
    const abrupt = Math.abs(previousX) >= FLICK_ACCELERATION;
    previousX = x;
    if (
      quiet?.rested &&
      Math.sign(x) === stroke?.sign &&
      force !== null &&
      force > STILL_ACCELERATION &&
      Math.abs(x) >= LAUNCH_LATERAL_RATIO * force
    )
      release();
    const tracking = stroke?.launched && time - stroke.time <= MAX_STROKE_MS ? stroke : undefined;
    const roundTrip = tracking && tracking.count >= 3;
    const interval = time - lastForceTime;
    const sparse = interval >= 25 && interval <= 50;
    if (
      force === null ||
      interval > MAX_PUSH_GAP_MS ||
      interval <= 0 ||
      interval > 2 * previousInterval
    )
      impulse = undefined;
    previousInterval = interval;
    if (!sparse || force === null) peak = undefined;
    if (force === null) {
      push = undefined;
      if (!tracking || interval > MAX_PUSH_GAP_MS) {
        quiet = undefined;
        direction = undefined;
        stroke = undefined;
        blocked = true;
      }
      return noFlick;
    }

    lastForceTime = time;
    if (force <= STILL_ACCELERATION) {
      if (!stroke) impulse = undefined;
      push = undefined;
      offAxisSince = undefined;
      if (
        !quiet ||
        time <= quiet.time ||
        (roundTrip && Math.abs(x - quiet.x) > RELEASE_ACCELERATION) ||
        Math.hypot(roll - quiet.roll, pitch - quiet.pitch) >
          Math.max(
            tracking ? GRIP_RADIUS : 0,
            (RELEASE_DEGREES_PER_SECOND * (time - quiet.time)) / 1000,
          )
      ) {
        quiet = { time, roll, pitch, force, x, abrupt, rested: false };
        return noFlick;
      }
      // A steady crossing through zero is still part of the shake.
      const elapsed = time - quiet.time;
      const settled = quiet.abrupt || Math.abs(x - quiet.x) <= (RELEASE_JERK * elapsed) / 1000;
      const braked =
        !roundTrip && (tracking?.count !== 2 || quiet.abrupt) && blocked && direction !== undefined;
      const still = Math.max(force, quiet.force) <= RELEASE_ACCELERATION;
      if (still && tracking?.count === 2) quiet.rested = true;
      if (settled && ((braked && still) || elapsed >= MAX_PUSH_GAP_MS)) release();
      quiet.force = force;
      return noFlick;
    }

    quiet = undefined;
    const strength = Math.abs(x);
    const softReturn = tracking && tracking.count !== 2;
    const rhythmic = tracking && tracking.count >= RHYTHM_STROKES;
    const lateralRatio = tracking ? 0.6 : LAUNCH_LATERAL_RATIO;
    if (strength < lateralRatio * force) {
      impulse = undefined;
      push = undefined;
      offAxisSince ??= time;
      if (!stroke && (force >= FLICK_ACCELERATION || time - offAxisSince >= 50)) blocked = true;
      return noFlick;
    }

    offAxisSince = undefined;
    const sign = x > 0 ? 1 : -1;
    direction ??= sign;
    if (
      strength < LAUNCH_LATERAL_RATIO * force ||
      roundTrip ||
      (tracking?.count === 2 && direction === sign)
    )
      impulse = undefined;
    else if (!stroke && !blocked) impulse ??= trackImpulse(time);
    const reversal = impulse?.(time, interval, direction * x);
    if (reversal && tracking?.count === 2 && strength >= 1.75) {
      release();
      push = undefined;
      direction = sign;
      stroke = { sign, time, count: 1, launched: true };
      impulse = trackImpulse(time, reversal.opposite, reversal.brakePeak, reversal.launchSpeed);
      return { flick: sign };
    }
    if (direction !== sign) blocked = true;
    if (push && push.sign !== sign) push = undefined;
    // A slow sensor may capture only one peak per direction during a fast shake.
    if (sparse && strength >= FLICK_ACCELERATION && peak?.sign !== sign) {
      const count = peak && time - peak.time <= MAX_PEAK_GAP_MS ? peak.count + 1 : 1;
      peak = { sign, time, count };
      const possibleBrake = count === RHYTHM_STROKES && stroke?.count === RHYTHM_STROKES - 1;
      if (count >= RHYTHM_STROKES && stroke?.sign !== sign && !possibleBrake) {
        push = undefined;
        stroke = { sign, time, count, launched: true };
        return { flick: sign, continuous: true };
      }
    }
    const threshold = softReturn ? 2.2 : FLICK_ACCELERATION;
    const confirmation = !stroke || softReturn ? 1.75 : 2.5;
    const floor = push && !rhythmic ? push.strength / 2 : 0;
    const minimum = !stroke || push ? Math.max(confirmation, floor) : threshold;
    if (stroke?.sign === sign || strength < minimum) {
      push = undefined;
      return noFlick;
    }

    // A sudden spike needs another reading to distinguish it from a single jolt.
    if (!push || (!tracking && strength > 2 * push.strength)) push = { sign, time, strength };
    const duration = time - push.time;
    if (duration < (stroke ? PUSH_MS : LAUNCH_MS)) return noFlick;
    if (duration > MAX_PUSH_GAP_MS) {
      blocked = true;
      return noFlick;
    }
    const first = push.strength;
    push = undefined;
    if (!stroke) {
      if (Math.max(first, strength) < LAUNCH_PEAK || (first + strength) / 2 < LAUNCH_AVERAGE)
        return noFlick;
      stroke = { sign, time, count: 1, launched: !blocked };
      if (blocked) return noFlick;
      return { flick: direction };
    }

    // Three strokes can be one push, brake and return. The fourth establishes a rhythm.
    const gap = time - stroke.time;
    if (gap < MIN_STROKE_MS) return noFlick;
    const count = gap <= MAX_STROKE_MS ? stroke.count + 1 : 1;
    stroke = { sign, time, count, launched: count >= RHYTHM_STROKES || (count > 1 && !!tracking) };
    return count >= RHYTHM_STROKES ? { flick: sign, continuous: true } : noFlick;
  };
}

const waiting: MotionReading = { ready: false, quiet: false, tilt: 0, pitch: 0, flick: 0 };

function calibrate(values: number[], start: number, stop: number) {
  values.sort((a, b) => a - b);
  const low = values[0],
    high = values[values.length - 1];
  const radius = Math.max(GRIP_RADIUS, (high - low) / 2);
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

export function createMotionDetector(): (
  sample: MotionSample,
  touchPaused?: boolean,
) => MotionReading {
  let previousTime = 0;
  let previousAngle = 0;
  let orientation = 0;
  let hold: { start: number; rolls: number[]; pitches: number[] } | undefined;
  let polarity = 1;
  let grip:
    | {
        tilt: number;
        pitch: number;
        horizontal: ReturnType<typeof calibrate>;
        vertical: ReturnType<typeof calibrate>;
        forward: ReturnType<typeof createForwardDetector>;
        flick?: ReturnType<typeof createFlickDetector>;
      }
    | undefined;

  return (sample, touchPaused = false) => {
    const { time, angle, acceleration } = sample;
    const gravity = Number.isFinite(time) ? measuredGravity(sample) : null;
    const elapsed = time - previousTime;
    if (angle !== previousAngle || elapsed < 0 || elapsed >= STALE_MS) {
      hold = undefined;
      grip = undefined;
    }
    if (!gravity) {
      if (!grip) return waiting;
      grip.forward(time, elapsed, 0, null);
      grip.flick?.(time, 0, null, 0, 0);
      grip.tilt = grip.pitch = 0;
      return { ready: true, tilt: 0, pitch: 0, flick: 0, quiet: false };
    }
    previousTime = time;
    previousAngle = angle;

    if (!grip) {
      const next = gripAngle(angle, gravity);
      if (orientation !== next) hold = undefined;
      orientation = next;
    }
    const radians = (orientation * Math.PI) / 180;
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
        forward: createForwardDetector(),
        horizontal: calibrate(hold.rolls, 7, 6),
        vertical: calibrate(hold.pitches, 10, 8),
      };
      hold = undefined;
    }
    if (touchPaused) grip.flick = undefined;
    else grip.flick ??= createFlickDetector(time - elapsed);
    const side = polarity * (ax * cos - ay * sin);
    const flick = grip.flick?.(time, side, acceleration ? force : null, roll, pitch) ?? noFlick;
    const up = ax * sin + ay * cos;
    const span = Math.hypot(y, z);
    const away = span > 1 ? (up * z - az * y) / span : 0;
    const trackPitch =
      orientation % 180 !== 0 && (force <= STILL_ACCELERATION || Math.abs(side) <= 0.5 * force);
    const leadingEdge = trackPitch && Math.abs(up) >= 0.7 * force && polarity * up * away >= 0;
    const forward = grip.forward(
      time,
      elapsed,
      leadingEdge ? Math.sign(polarity * up) * Math.hypot(up, az) : away,
      acceleration && !touchPaused ? force : null,
      trackPitch ? pitch : undefined,
      away,
    );
    grip.tilt = grip.horizontal(roll, grip.tilt);
    grip.pitch = grip.vertical(pitch, grip.pitch);
    if (Math.abs(grip.tilt) < MIN_SECONDARY_RATIO * Math.abs(grip.pitch)) grip.tilt = 0;
    else if (Math.abs(grip.pitch) < MIN_SECONDARY_RATIO * Math.abs(grip.tilt)) grip.pitch = 0;
    return {
      ready: true,
      tilt: grip.tilt,
      pitch: grip.pitch,
      ...flick,
      forward,
      quiet: force <= STILL_ACCELERATION,
    };
  };
}
