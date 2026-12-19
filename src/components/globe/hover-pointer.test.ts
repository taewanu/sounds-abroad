import { expect, test } from 'vitest';

import { isHoverMove, LANDING_NAME_HOLD_PX, moveHover, targetForPointer } from './hover-pointer';

const CLICK = { x: 300, y: 200 };
const mouse = { pointerId: 1, pointerType: 'mouse' };
const landed = { cursor: CLICK, aimedAt: CLICK, owner: mouse };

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
  expect(held.aimedAt).toEqual(CLICK);

  const away = moveHover(held, mouse, { ...edge, x: edge.x + 1 });
  expect(away.aimedAt).toBeNull();
  expect(moveHover(away, mouse, CLICK).aimedAt).toBeNull();
});

test('a pen cannot inherit a mouse target or landing hold', () => {
  const target = { ...mouse, code: 'selected' };
  const pen = { pointerId: 2, pointerType: 'pen' };

  expect(targetForPointer(target, mouse)).toBe(target.code);
  expect(targetForPointer(target, pen)).toBeNull();
  expect(targetForPointer(target, { ...pen, pointerId: mouse.pointerId })).toBeNull();
  expect(moveHover(landed, pen, CLICK)).toEqual({ owner: pen, cursor: CLICK, aimedAt: null });
});
