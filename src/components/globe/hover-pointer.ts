import type { Point } from './tap-detect';

// Only a mouse or pen moving with no button held hovers: a finger cannot point
// without pressing, and a held button is a drag.
export function isHoverMove(e: Pick<PointerEvent, 'pointerType' | 'buttons'>): boolean {
  return canHover(e) && e.buttons === 0;
}

// A primary mouse or pen press is a click; a finger is not, since nothing named the land under it.
export function isPrimaryClick(e: Pick<PointerEvent, 'pointerType' | 'button'>): boolean {
  return canHover(e) && e.button === 0;
}

function canHover(e: Pick<PointerEvent, 'pointerType'>): boolean {
  return e.pointerType === 'mouse' || e.pointerType === 'pen';
}

type PointerIdentity = Pick<PointerEvent, 'pointerId' | 'pointerType'>;
export type PickNamedCountry = (x: number, y: number) => string | null;

// After a release that lands where it aimed, a click-step or a drag that kept its promise,
// the landed country keeps the name until the pointer moves this many screen pixels from
// the release.
export const LANDING_NAME_HOLD_PX = 24;

export interface HoverPointer {
  // Client coordinates stay fixed while the chart sheet moves the canvas.
  cursor: Point | null;
  owner: PointerIdentity | null;
  // Another device can hover without ending the landing pointer's hold.
  hold: { owner: PointerIdentity; at: Point } | null;
}

export const NO_HOVER_POINTER: HoverPointer = { cursor: null, owner: null, hold: null };

export function holdsName({ owner, hold }: HoverPointer): boolean {
  return (
    hold !== null &&
    owner?.pointerId === hold.owner.pointerId &&
    owner.pointerType === hold.owner.pointerType
  );
}

export function moveHover(state: HoverPointer, owner: PointerIdentity, at: Point): HoverPointer {
  const hover = { cursor: at, owner, hold: state.hold };
  const origin = hover.hold?.at;
  if (
    origin &&
    holdsName(hover) &&
    Math.hypot(at.x - origin.x, at.y - origin.y) > LANDING_NAME_HOLD_PX
  ) {
    hover.hold = null;
  }
  return hover;
}
