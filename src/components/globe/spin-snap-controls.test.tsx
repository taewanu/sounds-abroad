import { fireEvent, render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { COUNTRIES } from '@/lib/countries';

import { index } from './country-index.fixture';
import { NO_HOVER_POINTER } from './hover-pointer';
import { tuning } from './phone-tuning';
import { SpinSnapControls } from './spin-snap-controls';

const canvas = document.createElement('canvas');
const gl = { domElement: canvas };

vi.mock('@react-three/fiber', () => ({
  useThree: (select: (state: { gl: typeof gl }) => unknown) => select({ gl }),
  useFrame: () => {},
}));

const [initial, hovered, other] = COUNTRIES;
const mouse = { pointerType: 'mouse', pointerId: 1, clientX: 100, clientY: 100 };
const pen = { ...mouse, pointerType: 'pen', pointerId: 2 };

function controlProps() {
  const pick = (x: number, y: number) =>
    x === mouse.clientX && y === mouse.clientY ? hovered.code : other.code;
  return {
    countryIndex: [],
    initialCode: initial.code,
    targetCode: initial.code,
    reducedMotion: false,
    sensitivity: 1,
    friction: 4,
    horizontalLock: false,
    bounce: 0,
    fair: false,
    visited: new Set<string>(),
    readMode: false,
    onSettle: vi.fn(),
    onEmphasisChange: vi.fn(),
    pickRef: { current: pick },
    hoverRef: { current: NO_HOVER_POINTER },
  };
}

function renderControls() {
  const props = controlProps();
  render(<SpinSnapControls {...props} />);
  return props.onSettle;
}

function click(pointer: typeof mouse) {
  fireEvent.pointerDown(canvas, pointer);
  fireEvent.pointerUp(canvas, pointer);
}

test('the canvas blocks a context menu during a drag and restores it after release', () => {
  const onSettle = renderControls();
  const menu = () => fireEvent.contextMenu(canvas, { button: 2, cancelable: true });
  fireEvent.pointerDown(canvas, { ...mouse, button: 2, buttons: 2 });
  expect(menu()).toBe(true);
  fireEvent.pointerUp(canvas, { ...mouse, button: 2 });
  expect(onSettle).not.toHaveBeenCalled();

  fireEvent.pointerDown(canvas, { ...mouse, buttons: 1 });
  fireEvent.pointerMove(canvas, { ...mouse, clientX: 125, buttons: 1 });
  expect(menu()).toBe(false);
  fireEvent.pointerMove(canvas, { ...mouse, buttons: 1 });
  fireEvent.pointerMove(canvas, { ...mouse, buttons: 1 });
  expect(onSettle).not.toHaveBeenCalled();
  fireEvent.pointerUp(canvas, mouse);
  expect(onSettle).toHaveBeenCalledExactlyOnceWith(initial.code, false, false, 'gesture');
  expect(menu()).toBe(true);
});

test('canvas presses follow read mode changes without remounting the globe', () => {
  const props = controlProps();
  const { rerender } = render(<SpinSnapControls {...props} />);

  rerender(<SpinSnapControls {...props} readMode />);
  click(mouse);
  expect(props.onSettle).not.toHaveBeenCalled();

  rerender(<SpinSnapControls {...props} />);
  click(mouse);
  expect(props.onSettle).toHaveBeenCalledExactlyOnceWith(hovered.code, true, false, 'gesture');
});

test.each(['pointerUp', 'pointerCancel'] as const)(
  'outlines arriving during a stationary drag update the highlight and %s landing',
  (end) => {
    const origin = COUNTRIES.find((country) => country.code === 'jp')!;
    const props = { ...controlProps(), initialCode: origin.code, targetCode: origin.code };
    const { rerender } = render(<SpinSnapControls {...props} />);
    const degreesPerPixel = (0.005 * 180) / Math.PI;
    const held = {
      ...mouse,
      buttons: 1,
      clientX: mouse.clientX + (origin.lon - 210) / degreesPerPixel,
      clientY: mouse.clientY + (64 - origin.lat) / degreesPerPixel,
    };
    fireEvent.pointerDown(canvas, mouse);
    fireEvent.pointerMove(canvas, held);
    fireEvent.pointerMove(canvas, held);
    expect(props.onEmphasisChange).toHaveBeenLastCalledWith({ kind: 'promise', code: origin.code });

    rerender(<SpinSnapControls {...props} countryIndex={index} />);
    expect(props.onEmphasisChange).toHaveBeenLastCalledWith({ kind: 'promise', code: 'us' });
    fireEvent[end](canvas, { ...held, buttons: 0 });
    expect(props.onSettle).toHaveBeenCalledExactlyOnceWith(
      'us',
      true,
      false,
      end === 'pointerUp' ? 'gesture' : 'external',
    );
  },
);

test.each(['mouse', 'pen'])('a first %s press picks land without a hover move', (pointerType) => {
  const onSettle = renderControls();
  click({ ...mouse, pointerType });
  expect(onSettle).toHaveBeenCalledWith(hovered.code, true, false, 'gesture');
});

test('a touch tap steps even after mouse hover', () => {
  const onSettle = renderControls();
  fireEvent.pointerMove(canvas, mouse);
  click({ ...pen, pointerType: 'touch' });
  expect(onSettle).toHaveBeenCalledWith(expect.any(String), true, true, 'gesture');
});

test.each([
  [pen, hovered.code],
  [{ ...pen, clientY: 110 }, other.code],
] as const)('a pen press after mouse hover picks its own coordinates (%#)', (press, expected) => {
  const onSettle = renderControls();
  fireEvent.pointerMove(canvas, mouse);
  click(press);
  expect(onSettle).toHaveBeenCalledWith(expected, true, false, 'gesture');
});

test('another pointer hovering cannot erase a stationary repeat step', () => {
  const onSettle = renderControls();
  click(pen);
  fireEvent.pointerMove(canvas, mouse);
  fireEvent.pointerMove(canvas, pen);
  click(pen);
  expect(onSettle).toHaveBeenNthCalledWith(2, expect.any(String), true, true, 'gesture');
});

test('a press on the selected country neither borrows nor clears another pointer’s hold', () => {
  const onSettle = renderControls();
  click(mouse);
  click(pen);
  expect(onSettle).toHaveBeenCalledTimes(1);
  click(mouse);
  expect(onSettle).toHaveBeenNthCalledWith(2, expect.any(String), true, true, 'gesture');
});

test('the landing pointer leaving ends its hold even while another pointer hovers', () => {
  const onSettle = renderControls();
  click(pen);
  fireEvent.pointerMove(canvas, mouse);
  fireEvent.pointerLeave(canvas, pen);
  click(pen);
  expect(onSettle).toHaveBeenCalledTimes(1);
});

test('the landing pointer can move beyond its hold while another press owns the globe', () => {
  const onSettle = renderControls();
  click(mouse);
  fireEvent.pointerDown(canvas, pen);
  fireEvent.pointerMove(canvas, { ...mouse, clientX: 150 });
  fireEvent.pointerUp(canvas, pen);
  fireEvent.pointerMove(canvas, mouse);
  click(mouse);
  expect(onSettle).toHaveBeenCalledTimes(1);
});

test('only uninterrupted trials with visible country names can be scored', () => {
  const props = controlProps();
  const { rerender } = render(<SpinSnapControls {...props} />);
  tuning.setState({ active: true, probe: true });
  function send(type: string, x: number, time: number) {
    const event = new PointerEvent(type, {
      pointerId: 3,
      pointerType: 'touch',
      clientX: x,
      clientY: 100,
      buttons: type === 'pointerup' ? 0 : 1,
    });
    Object.defineProperty(event, 'timeStamp', { value: time });
    fireEvent(canvas, event);
  }
  function flick(ms: number) {
    send('pointerdown', 100, 0);
    send('pointermove', 120, ms);
    send('pointerup', 120, ms + 1);
  }
  try {
    flick(20);
    expect(tuning.getState().lastRelease?.probe).toBeFalsy();
    rerender(<SpinSnapControls {...props} countryIndex={index} />);
    flick(80);
    expect(tuning.getState().lastRelease).toEqual({ speed: 1.5, probe: true });
    send('pointerdown', 100, 100);
    send('pointercancel', 100, 102);
    expect(tuning.getState().lastRelease).toBeNull();
    send('pointerdown', 100, 120);
    send('pointermove', 120, 140);
    rerender(<SpinSnapControls {...props} countryIndex={index} readMode />);
    send('pointerup', 120, 141);
    expect(tuning.getState().lastRelease?.probe).toBeFalsy();
  } finally {
    tuning.setState(tuning.getInitialState());
  }
});
