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

export type PointerIdentity = Pick<PointerEvent, 'pointerId' | 'pointerType'>;
export type PickNamedCountry = (x: number, y: number) => string | null;

function samePointer(a: PointerIdentity | null, b: PointerIdentity): boolean {
  return a?.pointerId === b.pointerId && a.pointerType === b.pointerType;
}

export function targetForPointer(
  owner: PointerIdentity | null,
  pointer: PointerIdentity & Pick<PointerEvent, 'clientX' | 'clientY'>,
  pick: PickNamedCountry | null,
): string | null {
  // A mouse can press before its first move on a freshly loaded canvas.
  const owns = owner ? samePointer(owner, pointer) : pointer.pointerType === 'mouse';
  return owns && pick ? pick(pointer.clientX, pointer.clientY) : null;
}

// After a release that lands where it aimed, a click-step or a drag that kept its promise,
// the landed country keeps the name until the pointer moves this many screen pixels from
// the release.
export const LANDING_NAME_HOLD_PX = 24;

export interface HoverPointer {
  // Client coordinates stay fixed while the chart sheet moves the canvas.
  cursor: Point | null;
  aimedAt: Point | null;
  owner: PointerIdentity | null;
}

export const NO_HOVER_POINTER: HoverPointer = { cursor: null, aimedAt: null, owner: null };

export function moveHover(state: HoverPointer, owner: PointerIdentity, at: Point): HoverPointer {
  const { aimedAt } = state;
  const held =
    aimedAt !== null &&
    samePointer(state.owner, owner) &&
    Math.hypot(at.x - aimedAt.x, at.y - aimedAt.y) <= LANDING_NAME_HOLD_PX;
  return { cursor: at, aimedAt: held ? aimedAt : null, owner };
}
