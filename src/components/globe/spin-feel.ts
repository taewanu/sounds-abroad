export const PRECISION_SPEED_PX_PER_MS = 0.15;
const FULL_SPEED_PX_PER_MS = 0.65;
const PRECISION_SCALE = 0.1;

export function mouseDragScale(speedPxPerMs: number): number {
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
