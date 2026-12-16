import { expect, test } from 'vitest';

import {
  type HoverPointer,
  type HoverPointerEvent,
  isHoverMove,
  NO_HOVER_POINTER,
  nextHoverPointer,
  LANDING_NAME_HOLD_PX,
  targetForPointer,
} from './hover-pointer';
import type { Point } from './tap-detect';

const CLICK = { x: 300, y: 200 };

function pointer(
  type: 'down' | 'up' | 'move',
  at: Point,
  pointerType = 'mouse',
  button = 0,
  pointerId = 1,
) {
  const buttons = type === 'move' ? 0 : 1;
  return { type, at, pointerId, pointerType, button, buttons } satisfies HoverPointerEvent;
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
  const edge = { x: CLICK.x + LANDING_NAME_HOLD_PX, y: CLICK.y };

  const state = replay([
    ...clickStep(CLICK),
    pointer('move', { x: CLICK.x + 3, y: CLICK.y }),
    pointer('move', edge),
  ]);

  expect(state.cursor).toEqual(edge);
  expect(state.aimedAt).toEqual(CLICK);
});

test('nextHoverPointer ends the hold once the mouse moves past the hold distance', () => {
  const away = { x: CLICK.x, y: CLICK.y + LANDING_NAME_HOLD_PX + 1 };

  const state = replay([...clickStep(CLICK), pointer('move', away), pointer('move', CLICK)]);

  expect(state.cursor).toEqual(CLICK);
  expect(state.aimedAt).toBeNull();
});

test('nextHoverPointer ends the hold when the pointer leaves the globe, even if it returns near the click', () => {
  const state = replay([...clickStep(CLICK), { type: 'leave' }, pointer('move', CLICK)]);

  expect(state.aimedAt).toBeNull();
});

test('nextHoverPointer measures the hold from the latest click-step', () => {
  const secondClick = { x: CLICK.x + LANDING_NAME_HOLD_PX, y: CLICK.y };
  const pastFirst = { x: secondClick.x + LANDING_NAME_HOLD_PX, y: CLICK.y };

  const state = replay([
    ...clickStep(CLICK),
    ...clickStep(secondClick),
    pointer('move', pastFirst),
  ]);

  expect(state.aimedAt).toEqual(secondClick);
});

test('nextHoverPointer holds the name from where a drag release kept its promise', () => {
  const release = { x: CLICK.x + 120, y: CLICK.y };
  const nearRelease = { x: release.x + 3, y: release.y };

  const state = replay([
    pointer('down', CLICK),
    pointer('up', release),
    pointer('move', nearRelease),
  ]);

  expect(state.aimedAt).toEqual(release);
});

test('nextHoverPointer holds nothing when the release commits no landing', () => {
  const release = { x: CLICK.x + 120, y: CLICK.y };

  const state = replay([
    pointer('down', CLICK),
    pointer('up', release),
    { type: 'noLanding' },
    pointer('move', release),
  ]);

  expect(state.cursor).toEqual(release);
  expect(state.aimedAt).toBeNull();
});

test('nextHoverPointer holds nothing after a secondary-button click', () => {
  const state = replay([
    pointer('down', CLICK, 'mouse', 2),
    pointer('up', CLICK, 'mouse', 2),
    pointer('move', CLICK),
  ]);

  expect(state.aimedAt).toBeNull();
});

test('nextHoverPointer never hovers or holds a name for touch', () => {
  const state = replay([
    pointer('down', CLICK, 'touch'),
    pointer('up', CLICK, 'touch'),
    pointer('move', { x: CLICK.x + 1, y: CLICK.y }, 'touch'),
  ]);

  expect(state).toEqual(NO_HOVER_POINTER);
});

test('nextHoverPointer points again where a mouse click let go, without waiting for a move', () => {
  expect(replay(clickStep(CLICK)).cursor).toEqual(CLICK);
});

test('a pen cannot inherit a mouse target or landing hold', () => {
  const mouse = replay(clickStep(CLICK));
  if (!mouse.owner) throw new Error('Expected a mouse owner');
  const target = { ...mouse.owner, code: 'us' };
  const pen = pointer('move', CLICK, 'pen', 0, 2);

  expect(targetForPointer(target, pointer('down', CLICK))).toBe('us');
  expect(targetForPointer(target, pointer('down', CLICK, 'pen', 0, 2))).toBeNull();
  expect(targetForPointer(target, pointer('down', CLICK, 'pen'))).toBeNull();
  expect(nextHoverPointer(mouse, pen)).toMatchObject({
    owner: { pointerId: 2, pointerType: 'pen' },
    aimedAt: null,
  });
});
