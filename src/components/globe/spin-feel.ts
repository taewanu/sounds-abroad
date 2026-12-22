import { TAP_MAX_PX } from './tap-detect';

export const EL_LIMIT = (75 * Math.PI) / 180;

const PRECISION_SPEED_PX_PER_MS = 0.15;
const FULL_SPEED_PX_PER_MS = 0.65;
const PRECISION_SCALE = 0.1;
const MOUSE_SPEED_WINDOW_MS = 16;

export interface MouseMove {
  dx: number;
  dy: number;
  dt: number;
}

export function mouseDrag(current: MouseMove, previous: readonly MouseMove[]) {
  let { dx, dy, dt } = current;
  if (dx === 0 && dy === 0) return { moves: [], vx: 0, vy: 0, scale: PRECISION_SCALE };

  const moves = [current];
  for (const move of previous) {
    if (dt >= MOUSE_SPEED_WINDOW_MS) break;
    moves.push(move);
    dx += move.dx;
    dy += move.dy;
    dt += move.dt;
  }
  const distance = Math.hypot(dx, dy);
  const elapsed = distance <= TAP_MAX_PX ? Math.max(dt, MOUSE_SPEED_WINDOW_MS) : dt;
  return { moves, vx: dx / elapsed, vy: dy / elapsed, scale: mouseDragScale(distance / elapsed) };
}

function mouseDragScale(speedPxPerMs: number): number {
  if (speedPxPerMs <= PRECISION_SPEED_PX_PER_MS) return PRECISION_SCALE;
  if (speedPxPerMs >= FULL_SPEED_PX_PER_MS) return 1;
  const t =
    (speedPxPerMs - PRECISION_SPEED_PX_PER_MS) / (FULL_SPEED_PX_PER_MS - PRECISION_SPEED_PX_PER_MS);
  return PRECISION_SCALE + (1 - PRECISION_SCALE) * t * t * (3 - 2 * t);
}

// Maps the flick speed at release (screen px per ms, signed) to the globe's
// initial spin speed (radians per second, signed). This is the heart of the
// swipe feel: how a hard fling versus a gentle nudge translates into travel.
// Linear for now; an eased or capped curve is one lever to tune by hand.
export function flickToSpin(flickPxPerMs: number): number {
  return flickPxPerMs * 6;
}
