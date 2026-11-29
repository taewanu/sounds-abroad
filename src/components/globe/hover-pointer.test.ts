import { expect, test } from 'vitest';

import {
  type HoverPointer,
  type HoverPointerEvent,
  isHoverMove,
  NO_HOVER_POINTER,
  nextHoverPointer,
  STEP_NAME_HOLD_PX,
} from './hover-pointer';
import { TAP_MAX_PX } from './spin-gesture';
import type { Point } from './tap-detect';

const CLICK = { x: 300, y: 200 };

function pointer(type: 'down' | 'up' | 'move', at: Point, pointerType = 'mouse', button = 0) {
  const buttons = type === 'move' ? 0 : 1;
  return { type, at, pointerType, button, buttons } satisfies HoverPointerEvent;
}

function clickStep(at: Point): HoverPointerEvent[] {
  return [pointer('down', at), pointer('up', at)];
}

function replay(events: HoverPointerEvent[]): HoverPointer {
  return events.reduce(nextHoverPointer, NO_HOVER_POINTER);
}

test.each(['mouse', 'pen'])('isHoverMove counts a %s moving with no button held', (pointerType) => {
  expect(isHoverMove({ pointerType, buttons: 0 })).toBe(true);
});

test('isHoverMove never counts touch input', () => {
  expect(isHoverMove({ pointerType: 'touch', buttons: 0 })).toBe(false);
  expect(isHoverMove({ pointerType: 'touch', buttons: 1 })).toBe(false);
});

test('isHoverMove does not count a mouse dragging with a button held', () => {
  expect(isHoverMove({ pointerType: 'mouse', buttons: 1 })).toBe(false);
});

test('nextHoverPointer holds the name while the mouse stays within the hold distance of a click-step', () => {
  const edge = { x: CLICK.x + STEP_NAME_HOLD_PX, y: CLICK.y };

  const state = replay([
    ...clickStep(CLICK),
    pointer('move', { x: CLICK.x + 3, y: CLICK.y }),
    pointer('move', edge),
  ]);

  expect(state.cursor).toEqual(edge);
  expect(state.stepClickAt).toEqual(CLICK);
});

test('nextHoverPointer ends the hold once the mouse moves past the hold distance', () => {
  const away = { x: CLICK.x, y: CLICK.y + STEP_NAME_HOLD_PX + 1 };

  const state = replay([...clickStep(CLICK), pointer('move', away), pointer('move', CLICK)]);

  expect(state.cursor).toEqual(CLICK);
  expect(state.stepClickAt).toBeNull();
});

test('nextHoverPointer ends the hold when the pointer leaves the globe, even if it returns near the click', () => {
  const state = replay([...clickStep(CLICK), { type: 'leave' }, pointer('move', CLICK)]);

  expect(state.stepClickAt).toBeNull();
});

test('nextHoverPointer measures the hold from the latest click-step', () => {
  const secondClick = { x: CLICK.x + STEP_NAME_HOLD_PX, y: CLICK.y };
  const pastFirst = { x: secondClick.x + STEP_NAME_HOLD_PX, y: CLICK.y };

  const state = replay([
    ...clickStep(CLICK),
    ...clickStep(secondClick),
    pointer('move', pastFirst),
  ]);

  expect(state.stepClickAt).toEqual(secondClick);
});

test('nextHoverPointer holds nothing after a press that drifts past the tap distance and flings', () => {
  const release = { x: CLICK.x + TAP_MAX_PX + 1, y: CLICK.y };

  const state = replay([pointer('down', CLICK), pointer('up', release), pointer('move', release)]);

  expect(state.stepClickAt).toBeNull();
});

test('nextHoverPointer holds nothing after a secondary-button click', () => {
  const state = replay([
    pointer('down', CLICK, 'mouse', 2),
    pointer('up', CLICK, 'mouse', 2),
    pointer('move', CLICK),
  ]);

  expect(state.stepClickAt).toBeNull();
});

test('nextHoverPointer never hovers or holds a name for touch', () => {
  const state = replay([
    pointer('down', CLICK, 'touch'),
    pointer('up', CLICK, 'touch'),
    pointer('move', { x: CLICK.x + 1, y: CLICK.y }, 'touch'),
  ]);

  expect(state).toEqual(NO_HOVER_POINTER);
});
