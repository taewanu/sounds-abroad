import type { Point } from './tap-detect';

// Only a mouse or pen moving with no button held hovers: a finger cannot point
// without pressing, and a held button is a drag.
export function isHoverMove(e: Pick<PointerEvent, 'pointerType' | 'buttons'>): boolean {
  return e.pointerType !== 'touch' && e.buttons === 0;
}

// A primary mouse or pen press is a click; a finger is not, since nothing named the land under it.
export function isPrimaryClick(e: Pick<PointerEvent, 'pointerType' | 'button'>): boolean {
  return e.pointerType !== 'touch' && e.button === 0;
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
}

export const NO_HOVER_POINTER: HoverPointer = { cursor: null, pressedAt: null, aimedAt: null };

type PointerFields = Pick<PointerEvent, 'pointerType' | 'button' | 'buttons'>;

export type HoverPointerEvent =
  | ({ type: 'down' | 'up' | 'move'; at: Point } & PointerFields)
  // The last release flung instead, so it aimed at nothing and holds no name.
  | { type: 'leave' | 'flung' };

export function nextHoverPointer(state: HoverPointer, event: HoverPointerEvent): HoverPointer {
  switch (event.type) {
    // A press starts a step or a spin, which turns the globe under a still cursor.
    case 'down':
      return { cursor: null, pressedAt: isPrimaryClick(event) ? event.at : null, aimedAt: null };
    // A release steps, keeps a drag's promise, or flings; a fling arrives as 'flung' after it.
    // A mouse or pen still points where it let go, so the next click there reads that land.
    case 'up':
      return {
        cursor: event.pointerType === 'touch' ? state.cursor : event.at,
        pressedAt: null,
        aimedAt: state.pressedAt === null ? null : event.at,
      };
    case 'flung':
      return { ...state, aimedAt: null };
    case 'leave':
      return NO_HOVER_POINTER;
    case 'move': {
      const { aimedAt } = state;
      const held =
        aimedAt !== null &&
        Math.hypot(event.at.x - aimedAt.x, event.at.y - aimedAt.y) <= LANDING_NAME_HOLD_PX;
      return {
        ...state,
        cursor: isHoverMove(event) ? event.at : state.cursor,
        aimedAt: held ? aimedAt : null,
      };
    }
  }
}
