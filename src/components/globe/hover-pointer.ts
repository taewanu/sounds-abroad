import { TAP_MAX_PX } from './spin-gesture';
import { isTap, type Point } from './tap-detect';

// Only a mouse or pen moving with no button held hovers: a finger cannot point
// without pressing, and a held button is a drag.
export function isHoverMove(e: Pick<PointerEvent, 'pointerType' | 'buttons'>): boolean {
  return e.pointerType !== 'touch' && e.buttons === 0;
}

// After a click-step, the selected country keeps the name until the pointer moves this
// many screen pixels from the click.
export const STEP_NAME_HOLD_PX = 24;

export interface HoverPointer {
  // Canvas point of a hovering mouse or pen; null while nothing hovers.
  cursor: Point | null;
  // Canvas point where a primary mouse or pen press went down, until it is released.
  pressedAt: Point | null;
  // Canvas point of the last click-step, kept only while the selected country holds the name.
  stepClickAt: Point | null;
}

export const NO_HOVER_POINTER: HoverPointer = { cursor: null, pressedAt: null, stepClickAt: null };

type PointerFields = Pick<PointerEvent, 'pointerType' | 'button' | 'buttons'>;

export type HoverPointerEvent =
  | ({ type: 'down' | 'up' | 'move'; at: Point } & PointerFields)
  | { type: 'leave' };

export function nextHoverPointer(state: HoverPointer, event: HoverPointerEvent): HoverPointer {
  switch (event.type) {
    // A press starts a step or a spin, which turns the globe under a still cursor.
    case 'down': {
      const clicks = event.pointerType !== 'touch' && event.button === 0;
      return { cursor: null, pressedAt: clicks ? event.at : null, stepClickAt: null };
    }
    // The spin controls step on a release within the tap distance and fling otherwise.
    case 'up': {
      const { pressedAt } = state;
      const stepped = pressedAt !== null && isTap(pressedAt, event.at, TAP_MAX_PX);
      return { ...state, pressedAt: null, stepClickAt: stepped ? pressedAt : null };
    }
    case 'leave':
      return NO_HOVER_POINTER;
    case 'move': {
      const { stepClickAt } = state;
      const held =
        stepClickAt !== null &&
        Math.hypot(event.at.x - stepClickAt.x, event.at.y - stepClickAt.y) <= STEP_NAME_HOLD_PX;
      return {
        ...state,
        cursor: isHoverMove(event) ? event.at : state.cursor,
        stepClickAt: held ? stepClickAt : null,
      };
    }
  }
}
