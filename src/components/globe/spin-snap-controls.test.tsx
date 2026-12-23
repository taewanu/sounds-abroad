import { act, fireEvent, render, screen } from '@testing-library/react';
import { PerspectiveCamera } from 'three';
import { expect, test, vi, onTestFinished } from 'vitest';

import { COUNTRIES } from '@/lib/countries';
import { tourBridge } from '@/lib/tour-bridge';

import { index } from './country-index.fixture';
import { NO_HOVER_POINTER } from './hover-pointer';
import { MotionPreview } from './motion-preview';
import { motionPreview } from './motion-spin';
import { SpinSnapControls } from './spin-snap-controls';

const canvas = document.createElement('canvas');
const gl = { domElement: canvas };

const scene = { gl, camera: new PerspectiveCamera() };
let frame: (state: typeof scene, dt: number) => void;
vi.mock('@react-three/fiber', () => ({
  useThree: (select: (state: typeof scene) => unknown) => select(scene),
  useFrame: (callback: typeof frame) => {
    frame = callback;
  },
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

test('motion needs visible land even when the canvas is ready', () => {
  const props = controlProps();
  const { rerender } = render(<SpinSnapControls {...props} />);
  expect(motionPreview.canStart?.()).toBe(false);
  rerender(<SpinSnapControls {...props} countryIndex={index} />);
  expect(motionPreview.canStart?.()).toBe(true);
});

test('motion waits for touch, moves only the camera and restores it on Stop', () => {
  vi.useFakeTimers();
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('DeviceMotionEvent', Event);
  vi.stubGlobal('screen', { orientation: Object.assign(new EventTarget(), { angle: 0 }) });
  tourBridge.getState().setGlobeStatus('ready');
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    tourBridge.setState(tourBridge.getInitialState());
  });
  const props = controlProps();
  render(
    <>
      <SpinSnapControls {...props} countryIndex={index} />
      <MotionPreview onDismiss={vi.fn()} />
    </>,
  );
  const enable = () => fireEvent.click(screen.getByRole('button', { name: 'Enable' }));
  fireEvent.pointerDown(canvas, mouse);
  enable();
  expect(screen.getByRole('status').textContent).toContain('Wait');
  expect(motionPreview.frame).toBeNull();
  fireEvent.pointerCancel(canvas, mouse);
  for (let i = 0; i < 150; i++) frame(scene, 0.02);
  props.onSettle.mockClear();
  const before = scene.camera.position.clone();
  enable();
  const clock = vi
    .spyOn(Event.prototype, 'timeStamp', 'get')
    .mockImplementation(() => performance.now());
  onTestFinished(() => clock.mockRestore());
  function samples(count: number, x = 0, a = 0, forward = 0) {
    act(() => {
      for (let i = 0; i < count; i++) {
        vi.advanceTimersByTime(20);
        window.dispatchEvent(
          Object.assign(new Event('devicemotion'), {
            accelerationIncludingGravity: { x: x + a, y: forward, z: 9.5 },
            acceleration: { x: a, y: forward, z: 0 },
          }),
        );
        frame(scene, 0.02);
      }
    });
  }
  samples(5);
  expect(screen.getByText('Calibrating')).toBeTruthy();
  expect(props.onEmphasisChange).toHaveBeenLastCalledWith({
    kind: 'motion',
    code: initial.code,
  });
  samples(10);
  expect(screen.getByText('Neutral')).toBeTruthy();
  const distance = before.length();
  samples(5, -3);
  expect(scene.camera.position.length()).toBeLessThan(distance - 0.1);
  samples(30, -1.4);
  const close = scene.camera.position.length();
  expect(close).toBeLessThan(distance - 0.45);
  expect(close).toBeGreaterThan(distance - 0.55);
  expect(scene.camera.zoom).toBe(1);
  samples(40, -3);
  expect(scene.camera.position.length()).toBeCloseTo(distance - 0.3, 2);
  expect(screen.getByText('Right')).toBeTruthy();
  expect(scene.camera.position.equals(before)).toBe(false);
  expect(props.onEmphasisChange.mock.lastCall?.[0]).toMatchObject({ kind: 'motion' });
  const duringTilt = scene.camera.position.clone();
  window.dispatchEvent(new Event('devicemotion'));
  samples(30, -3);
  expect(screen.getByText('Right')).toBeTruthy();
  expect(scene.camera.position.equals(duringTilt)).toBe(false);
  samples(5, 0, -7);
  samples(5, 0, 7);
  expect(screen.getByText('Left')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Flicks · 1');
  expect(props.onEmphasisChange).toHaveBeenLastCalledWith({ kind: 'motion', code: null });
  samples(5, 0, 7);
  expect(screen.getByText('Right')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Flicks · 2');
  const dialog = screen.getByRole('dialog');
  const caught = scene.camera.position.clone();
  const finger = { pointerId: 9, pointerType: 'touch', button: 0 };
  fireEvent.pointerDown(dialog, finger);
  samples(12);
  samples(4, 0, 6);
  samples(4, 0, -6);
  fireEvent.pointerUp(dialog, finger);
  samples(1);
  samples(10, 0, -2);
  expect(screen.getByRole('status').textContent).toContain('Flicks · 2');
  expect(scene.camera.position.equals(caught)).toBe(true);
  fireEvent.pointerDown(dialog, finger);
  samples(12, -3);
  expect(scene.camera.position.equals(caught)).toBe(true);
  fireEvent.pointerUp(dialog, finger);
  samples(50, -3);
  expect(scene.camera.position.equals(caught)).toBe(true);
  expect(screen.getByText('Paused')).toBeTruthy();
  expect(props.onEmphasisChange.mock.lastCall?.[0]).toMatchObject({ kind: 'motion' });
  samples(20);
  samples(12, -3);
  expect(scene.camera.position.equals(caught)).toBe(false);
  fireEvent.pointerDown(dialog, finger);
  const held = scene.camera.position.clone();
  fireEvent.pointerCancel(dialog, finger);
  samples(10, -3);
  expect(scene.camera.position.equals(held)).toBe(true);
  samples(25);
  samples(5, 0, 0, 7);
  samples(5, 0, 0, -7);
  expect(screen.getByRole('status').textContent).toContain('Flicks · 3');
  samples(65);
  expect(scene.camera.position.length()).toBeCloseTo(distance - 0.3, 2);
  samples(105);
  const landed = scene.camera.position.clone();
  fireEvent.pointerDown(dialog, finger);
  samples(30);
  expect(scene.camera.position.equals(landed)).toBe(true);
  fireEvent.pointerUp(dialog, finger);
  samples(10);
  expect(scene.camera.position.length()).toBeCloseTo(distance - 0.55, 2);
  expect(screen.getByRole('status').textContent).toContain('Landed in');
  expect(props.onEmphasisChange.mock.lastCall?.[0]).toMatchObject({ kind: 'motion' });
  for (const acceleration of [7, -7, 7]) samples(3, 0, acceleration);
  for (const acceleration of [-7, 7, -7, 7]) {
    samples(3, 0, acceleration);
    expect(screen.getByText(acceleration > 0 ? 'Right' : 'Left')).toBeTruthy();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  samples(25, -3);
  expect(scene.camera.position.equals(before)).toBe(true);
  expect(props.onEmphasisChange).toHaveBeenLastCalledWith({ kind: 'rest', atCentre: true });
  expect(props.onSettle).not.toHaveBeenCalled();
  click(mouse);
  expect(props.onSettle).toHaveBeenCalledOnce();
});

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
