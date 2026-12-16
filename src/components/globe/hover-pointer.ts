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
export type HoverTarget = PointerIdentity & { code: string };

function samePointer(a: PointerIdentity | null, b: PointerIdentity): boolean {
  return a?.pointerId === b.pointerId && a.pointerType === b.pointerType;
}

export function targetForPointer(
  target: HoverTarget | null,
  pointer: PointerIdentity,
): string | null {
  return target && samePointer(target, pointer) ? target.code : null;
}

// After a release that lands where it aimed, a click-step or a drag that kept its promise,
// the landed country keeps the name until the pointer moves this many screen pixels from
// the release.
export const LANDING_NAME_HOLD_PX = 24;

export interface HoverPointer {
  // Canvas point of a hovering mouse or pen; null while nothing hovers.
  cursor: Point | null;
  // Canvas point where a primary mouse or pen press went down, until it is released.
  pressedAt: Point | null;
  // Canvas point of the last release that landed where it aimed, kept only while the
  // landed country holds the name.
  aimedAt: Point | null;
  owner: PointerIdentity | null;
}

export const NO_HOVER_POINTER: HoverPointer = {
  cursor: null,
  pressedAt: null,
  aimedAt: null,
  owner: null,
};

type PointerFields = PointerIdentity & Pick<PointerEvent, 'button' | 'buttons'>;

export type HoverPointerEvent =
  | ({ type: 'down' | 'up' | 'move'; at: Point } & PointerFields)
  // The last release did not commit a landing (it flung, or clicked the country already
  // selected), so it aimed at nothing and holds no name.
  | { type: 'leave' | 'noLanding' };

export function nextHoverPointer(state: HoverPointer, event: HoverPointerEvent): HoverPointer {
  switch (event.type) {
    // A press starts a step or a spin, which turns the globe under a still cursor.
    case 'down':
      return modeForPress(event);
    // A release steps, picks, keeps a drag's promise, or flings; if it committed no
    // landing, 'noLanding' arrives after it to drop the hold. A mouse or pen still
    // points where it let go, so the next click there reads that land.
    case 'up':
      if (!canHover(event)) return state;
      return {
        cursor: event.at,
        pressedAt: null,
        aimedAt: state.pressedAt !== null && samePointer(state.owner, event) ? event.at : null,
        owner: identityOf(event),
      };
    case 'noLanding':
      return { ...state, aimedAt: null };
    case 'leave':
      return NO_HOVER_POINTER;
    case 'move': {
      if (!isHoverMove(event)) return state;
      const { aimedAt } = state;
      const held =
        aimedAt !== null &&
        samePointer(state.owner, event) &&
        Math.hypot(event.at.x - aimedAt.x, event.at.y - aimedAt.y) <= LANDING_NAME_HOLD_PX;
      return {
        ...state,
        cursor: event.at,
        aimedAt: held ? aimedAt : null,
        owner: identityOf(event),
      };
    }
  }
}

function identityOf({ pointerId, pointerType }: PointerIdentity): PointerIdentity {
  return { pointerId, pointerType };
}

function modeForPress(event: PointerFields & { at: Point }): HoverPointer {
  return isPrimaryClick(event)
    ? { ...NO_HOVER_POINTER, pressedAt: event.at, owner: identityOf(event) }
    : NO_HOVER_POINTER;
}
