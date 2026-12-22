import { type MotionReading, STALE_MS } from './motion-detector';

const MAX_STEER_SPEED = 1.6;
const ACCELERATION = 4;
const FLICK_SPEED = 8.4;

export function createMotionSpin() {
  let offset = 0;
  let speed = 0;
  let target = 0;
  let spinning = false;
  let flicks = 0;

  return {
    steer({ ready, tilt, flick }: MotionReading) {
      if (!ready) {
        spinning = false;
        speed = target = 0;
        return;
      }
      target = tilt * MAX_STEER_SPEED;
      if (flick) {
        spinning = true;
        speed = flick * FLICK_SPEED;
        flicks++;
      }
    },
    advance(seconds: number, friction: number) {
      const dt = Math.min(seconds, STALE_MS / 1000);
      if (spinning) {
        speed *= Math.exp(-friction * dt);
        if (Math.abs(speed) < 0.2) {
          spinning = false;
          speed = 0;
        }
      } else {
        const step = ACCELERATION * dt;
        speed += Math.max(-step, Math.min(step, target - speed));
      }
      offset -= speed * dt;
      return { offset, speed, spinning, flicks };
    },
  };
}

export const motionPreview: {
  canStart: (() => boolean) | null;
  frame: ReturnType<typeof createMotionSpin>['advance'] | null;
} = { canStart: null, frame: null };
