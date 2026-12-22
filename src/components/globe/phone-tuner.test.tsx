import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { index } from './country-index.fixture';
import { lensTarget, lensUniforms, magnifiedAngle } from './country-lens';
import { PhoneTuner } from './phone-tuner';
import { defaults, tuning } from './phone-tuning';
import { initGestureState, reduce, type GestureConfig } from './spin-gesture';
import { isTap } from './tap-detect';

afterEach(() => {
  window.history.replaceState(null, '', '/');
  tuning.setState(tuning.getInitialState());
  vi.restoreAllMocks();
});

function openTuner() {
  window.history.replaceState(null, '', '/?tune=1');
  render(<PhoneTuner revision="preview-build" />);
}

test('the panel requires an explicit opt-in', () => {
  render(<PhoneTuner revision="preview-build" />);
  expect(screen.queryByRole('complementary')).toBeNull();
});

test('the touch preset and reset use the same gain as a drag outside the tuner', () => {
  const match = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query === '(pointer: coarse)' ? ({ matches: true } as MediaQueryList) : match(query),
  );
  const gain = lensTarget('promise', false, true);
  openTuner();
  const slider = screen.getByRole('slider', { name: 'Drag zoom' });
  expect(tuning.getState().values.drag).toBe(gain);
  fireEvent.change(slider, { target: { value: '2.5' } });
  expect(lensTarget('promise', false, true)).toBe(2.5);
  fireEvent.click(screen.getByText('Reset sliders'));
  expect(lensTarget('promise', false, true)).toBe(gain);
});

test('sliders update the lens, hit testing and tap boundary until reset', () => {
  openTuner();
  expect(screen.getAllByRole('slider')).toHaveLength(8);
  function set(name: string, value: string) {
    fireEvent.change(screen.getByRole('slider', { name }), { target: { value } });
  }
  set('Drag zoom', '2.75');
  set('Rest zoom', '1.3');
  set('Radius', '10');
  set('Tap distance', '3');
  expect(lensTarget('promise', false)).toBe(2.75);
  expect(lensTarget('rest', false)).toBe(1.3);
  expect(lensTarget('promise', true)).toBe(1);
  expect(lensUniforms.uLensRadius.value).toBeCloseTo(Math.PI / 18);
  expect(lensUniforms.uLensCosRadius.value).toBeCloseTo(Math.cos(Math.PI / 18));
  expect(magnifiedAngle(0.2, 2)).toBe(0.2);
  expect(isTap({ x: 0, y: 0 }, { x: 4, y: 0 })).toBe(false);
  fireEvent.click(screen.getByText('Reset sliders'));
  expect(tuning.getState().values).toEqual(defaults);
  expect(magnifiedAngle(0.2, 2)).toBeGreaterThan(0.2);
});

test('readability trials measure releases below the chosen threshold and store the scored speed', async () => {
  openTuner();
  const cfg: GestureConfig = {
    countryIndex: index,
    sensitivity: 1,
    friction: 2.5,
    bounce: 0.45,
    fair: false,
    visited: new Set(),
    horizontalLock: false,
    reducedMotion: false,
    readMode: false,
  };
  const initial = { ...initGestureState('th'), activePointerId: 1, mode: 'drag' as const, vx: 1 };
  const release = { type: 'pointerUp' as const, id: 1, x: 21, y: 0, t: 12, side: 'left' as const };
  expect(reduce(initial, release, cfg).state.mode).toBe('settle');
  const probe = screen.getByRole('checkbox');
  fireEvent.click(probe);
  const measured = reduce(initial, release, cfg);
  expect(measured.state.mode).toBe('fling');
  expect(measured.releaseSpeed).toBe(6);
  act(() => tuning.setState({ lastRelease: { speed: 6, probe: true } }));
  fireEvent.click(screen.getByText('Readable'));
  fireEvent.click(probe);
  fireEvent.change(screen.getByRole('slider', { name: 'Flick threshold' }), {
    target: { value: '5.5' },
  });
  expect(reduce(initial, release, cfg).state.mode).toBe('fling');
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  fireEvent.click(screen.getByText('Copy results'));
  await screen.findByText('Copied');
  expect(write.mock.calls[0][0]).toContain('Fastest readable: 6.00 rad/s');
  expect(write.mock.calls[0][0]).toContain('Flick threshold: 5.5 rad/s');
  expect(write.mock.calls[0][0]).toContain('preview-build');
});
