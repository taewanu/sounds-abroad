import { render } from '@testing-library/react';
import { PerspectiveCamera, Vector3 } from 'three';
import { beforeEach, expect, test, vi } from 'vitest';

import { lensUniforms } from './country-lens';
import { LensDriver } from './lens-driver';
import { motionPreview } from './motion-spin';

beforeEach(() => {
  motionPreview.frame = vi.fn();
  return () => {
    motionPreview.frame = null;
  };
});

let frame: (state: { camera: PerspectiveCamera }, dt: number) => void;
vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: typeof frame) => {
    frame = callback;
  },
}));

test('motion zoom scales the whole view and leaves the terrain undistorted', () => {
  const camera = new PerspectiveCamera(45, 0.5);
  const { rerender } = render(<LensDriver emphasis="motion-rest" reducedMotion={false} />);
  const project = (x: number) => new Vector3(x, 0, -3).project(camera).x;
  const near = project(0.1);
  const far = project(0.5);
  lensUniforms.uLensMagnify.value = 1.2;
  frame({ camera }, 0.02);
  expect(lensUniforms.uLensMagnify.value).toBe(1);
  rerender(<LensDriver emphasis="motion" reducedMotion={false} />);
  frame({ camera }, 0.02);
  expect(camera.zoom).toBeGreaterThan(1);
  expect(camera.zoom).toBeLessThan(1.35);
  frame({ camera }, 2);
  expect(lensUniforms.uLensMagnify.value).toBe(1);
  expect(project(0.1) / near).toBeCloseTo(1.35);
  expect(project(0.5) / far).toBeCloseTo(1.35);
  rerender(<LensDriver emphasis="motion-rest" reducedMotion={false} />);
  frame({ camera }, 0.02);
  expect(camera.zoom).toBeGreaterThan(1);
  expect(camera.zoom).toBeLessThan(1.35);
  frame({ camera }, 2);
  expect(project(0.5)).toBeCloseTo(far);
});

test.each(['rest', 'reduced'] as const)(
  'leaving motion resets camera zoom immediately on %s',
  (mode) => {
    const camera = new PerspectiveCamera(45, 0.5);
    const { rerender } = render(<LensDriver emphasis="motion" reducedMotion={false} />);
    frame({ camera }, 2);
    expect(camera.zoom).toBeGreaterThan(1);
    if (mode === 'rest') motionPreview.frame = null;
    else rerender(<LensDriver emphasis="motion" reducedMotion />);
    frame({ camera }, 0.02);
    expect(camera.zoom).toBe(1);
    if (mode === 'rest') rerender(<LensDriver emphasis="rest" reducedMotion={false} />);
    frame({ camera }, 2);
    expect(lensUniforms.uLensMagnify.value).toBe(mode === 'rest' ? 1.2 : 1);
  },
);
