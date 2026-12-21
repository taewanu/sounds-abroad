import { defaults, tuning } from './phone-tuning';

export const TAP_MAX_PX = defaults.tap;

export interface Point {
  x: number;
  y: number;
}

export function isTap(start: Point, end: Point): boolean {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  return Math.hypot(dx, dy) <= tuning.getState().values.tap;
}
