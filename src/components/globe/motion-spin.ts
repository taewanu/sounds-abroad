import { MAX_STROKE_MS, type MotionReading, STALE_MS } from './motion-detector';
import { EL_LIMIT } from './spin-feel';

const MAX_STEER_SPEED = 2.4;
const VERTICAL_SCALE = 0.5;
const ACCELERATION = 10;
const SPIN_SECONDS = 3.4;
const SPIN_BOOST = 3;
const MAX_SPIN_SPEED = 17;
const LANDING_SECONDS = 0.5;
const TURN = Math.PI * 2;
const SWING_ARC = TURN / 10;
const SWING_SECONDS = MAX_STROKE_MS / 1000;

type View = { az: number; el: number };
type Destination = View & { code: string };

function rollTo(
  from: View,
  to: Destination,
  direction: number,
  speed: number,
  forward: number,
  remaining: number,
) {
  const distance = (((direction * (from.az - to.az)) % TURN) + TURN) % TURN;
  const turns = forward ? 1 + Number(forward >= 6) + Number(forward >= 10) : 2;
  const travel = -direction * Math.max(turns * TURN + distance, forward ? remaining : 0);
  const launch = Math.max((3 * Math.abs(travel)) / SPIN_SECONDS, direction * speed + SPIN_BOOST);
  const duration = (3 * Math.abs(travel)) / Math.min(MAX_SPIN_SPEED, launch);
  return orbit(from, travel, to.el, duration);
}

function orbit(from: View, travel: number, elevation: number, duration: number) {
  let elapsed = 0;
  return (dt: number) => {
    elapsed = Math.min(duration, elapsed + dt);
    const left = 1 - elapsed / duration;
    const progress = 1 - left ** 3;
    const settle = Math.max(0, 1 - left * 1.5);
    return {
      az: from.az + travel * progress,
      el: from.el + (elevation - from.el) * settle ** 2 * (3 - 2 * settle),
      speed: (-travel * 3 * left ** 2) / duration,
      remaining: Math.abs(travel) * (1 - progress),
      done: left === 0,
    };
  };
}

function approach(speed: number, target: number, dt: number) {
  const step = ACCELERATION * dt;
  return speed + Math.max(-step, Math.min(step, target - speed));
}

export function createMotionSpin(draw: (previous: string | null) => Destination) {
  let view: View | undefined;
  let speed = 0;
  let verticalSpeed = 0;
  let remaining = 0;
  let horizontal = 0;
  let vertical = 0;
  let spin: ReturnType<typeof rollTo> | undefined;
  let pending:
    | { direction: number; count: number; continuous: boolean; forward: number }
    | undefined;
  let pause = 0;
  let result: Destination | null = null;
  let flicks = 0;

  const touches = new Set<number>();
  let awaitingNeutral: 'touch' | 'landing' | null = null;

  function brake() {
    if (spin) result = null;
    spin = undefined;
    pending = undefined;
    remaining = 0;
    speed = verticalSpeed = horizontal = vertical = 0;
  }

  return {
    get touchPaused() {
      return awaitingNeutral === 'touch';
    },
    touch(id: number, down: boolean) {
      if (down) {
        touches.add(id);
        brake();
        awaitingNeutral = 'touch';
      } else touches.delete(id);
    },
    steer({ ready, tilt, pitch, flick, continuous = false, forward = 0, quiet }: MotionReading) {
      if (!ready) {
        brake();
        return;
      }
      if (touches.size) return;
      if ((flick || forward) && awaitingNeutral !== 'touch') {
        awaitingNeutral = null;
        pause = 0;
        pending = {
          direction: flick || pending?.direction || Math.sign(speed) || 1,
          continuous,
          forward,
          count: (pending?.count ?? 0) + 1,
        };
        return;
      }
      if (pause > 0) return;
      if (awaitingNeutral) {
        if (quiet && !tilt && !pitch && !flick && !forward) awaitingNeutral = null;
        return;
      }
      if (spin || pending) return;
      if (!tilt) speed = 0;
      if (!pitch) verticalSpeed = 0;
      const gain = MAX_STEER_SPEED / Math.max(1, Math.hypot(tilt, pitch));
      horizontal = tilt * gain;
      vertical = pitch * gain * VERTICAL_SCALE;
    },
    advance(seconds: number, origin: View) {
      const dt = Math.min(seconds, STALE_MS / 1000);
      view ??= { az: origin.az, el: origin.el };
      if (pending) {
        if (pending.continuous) {
          spin = orbit(view, -pending.direction * SWING_ARC, view.el, SWING_SECONDS);
          result = null;
        } else {
          const to = pending.forward && spin && result ? result : draw(result?.code ?? null);
          spin = rollTo(view, to, pending.direction, speed, pending.forward, remaining);
          result = to;
        }
        horizontal = vertical = verticalSpeed = 0;
        flicks += pending.count;
        pending = undefined;
      }
      if (spin) {
        const next = spin(dt);
        view = { az: next.az, el: next.el };
        remaining = next.remaining;
        speed = next.done ? 0 : next.speed;
        if (next.done) {
          spin = undefined;
          pause = result === null ? 0 : LANDING_SECONDS;
          awaitingNeutral = 'landing';
        }
      } else if (pause > 0) {
        pause = Math.max(0, pause - dt);
      } else {
        speed = approach(speed, horizontal, dt);
        verticalSpeed = approach(verticalSpeed, vertical, dt);
        const el = view.el + verticalSpeed * dt;
        view = { az: view.az - speed * dt, el: Math.max(-EL_LIMIT, Math.min(EL_LIMIT, el)) };
        if (el !== view.el) verticalSpeed = 0;
        if (speed || verticalSpeed) result = null;
      }
      const swinging = spin !== undefined && result === null;
      const pace = spin ? Math.abs(speed) : Math.hypot(horizontal, vertical / VERTICAL_SCALE);
      const focus = swinging
        ? 0.6
        : speed || verticalSpeed
          ? Math.max(0, 1 - (pace / MAX_STEER_SPEED) ** 2)
          : null;
      return {
        ...view,
        focus,
        speed,
        verticalSpeed,
        spinning: !!spin && !swinging,
        paused: awaitingNeutral !== null && pause === 0,
        landed: spin ? null : (result?.code ?? null),
        flicks,
      };
    },
  };
}

export const motionPreview: {
  canStart: (() => boolean) | null;
  frame: ReturnType<typeof createMotionSpin>['advance'] | null;
} = { canStart: null, frame: null };
