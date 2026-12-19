import { expect, test } from 'vitest';

import { holdsName, isHoverMove, LANDING_NAME_HOLD_PX, moveHover } from './hover-pointer';

const CLICK = { x: 300, y: 200 };
const mouse = { pointerId: 1, pointerType: 'mouse' };
const landed = { cursor: CLICK, hold: { owner: mouse, at: CLICK }, owner: mouse };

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

test('a landing holds the name through the hold distance and releases it permanently beyond it', () => {
  const edge = { x: CLICK.x + LANDING_NAME_HOLD_PX, y: CLICK.y };
  const held = moveHover(landed, mouse, edge);
  expect(held.cursor).toEqual(edge);
  expect(held.hold?.at).toEqual(CLICK);

  const away = moveHover(held, mouse, { ...edge, x: edge.x + 1 });
  expect(away.hold).toBeNull();
  expect(moveHover(away, mouse, CLICK).hold).toBeNull();
});

test.each([
  { pointerId: 2, pointerType: 'mouse' },
  { pointerId: 1, pointerType: 'pen' },
])('another pointer cannot borrow or end the landing hold (%o)', (pointer) => {
  const switched = moveHover(landed, pointer, CLICK);
  expect(holdsName(switched)).toBe(false);
  const away = moveHover(switched, pointer, { x: 0, y: 0 });
  expect(holdsName(moveHover(away, mouse, CLICK))).toBe(true);
});
