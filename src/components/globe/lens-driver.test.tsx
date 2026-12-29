import { render } from '@testing-library/react';
import { PerspectiveCamera } from 'three';
import { expect, test, vi } from 'vitest';

import { lensUniforms } from './country-lens';
import { LensDriver } from './lens-driver';
import { motionPreview } from './motion-spin';

let frame: (state: { camera: PerspectiveCamera }, dt: number) => void;
vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: typeof frame) => {
    frame = callback;
  },
}));

test('motion leaves the projection and terrain undistorted even before the first label update', () => {
  const camera = new PerspectiveCamera(45, 0.5);
  const { rerender } = render(<LensDriver emphasis="rest" reducedMotion={false} />);
  lensUniforms.uLensMagnify.value = 1.2;
  motionPreview.frame = vi.fn();
  try {
    frame({ camera }, 0.02);
    expect(lensUniforms.uLensMagnify.value).toBe(1);
    rerender(<LensDriver emphasis="motion" reducedMotion={false} />);
    frame({ camera }, 2);
    expect(lensUniforms.uLensMagnify.value).toBe(1);
    expect(camera.zoom).toBe(1);
  } finally {
    motionPreview.frame = null;
  }
  rerender(<LensDriver emphasis="rest" reducedMotion={false} />);
  frame({ camera }, 2);
  expect(lensUniforms.uLensMagnify.value).toBe(1.2);
});
