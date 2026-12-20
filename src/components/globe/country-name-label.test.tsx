import { render } from '@testing-library/react';
import { type ReactNode } from 'react';
import { PerspectiveCamera } from 'three';
import { expect, test, vi } from 'vitest';

import { byIsoRings, index } from './country-index.fixture';
import { CountryNameLabel } from './country-name-label';
import { namedEntry } from './country-name-pick';
import { NO_HOVER_POINTER } from './hover-pointer';

const gl = { domElement: document.createElement('canvas') };
const viewport = { width: 600, height: 600 };
const camera = new PerspectiveCamera(45, 1, 0.1, 100);
let project: (object: null, view: PerspectiveCamera, size: typeof viewport) => number[];

vi.mock('@react-three/fiber', () => ({
  useThree: (select: (state: { gl: typeof gl }) => unknown) => select({ gl }),
}));
vi.mock('@react-three/drei', () => ({
  Html: ({
    calculatePosition,
    children,
  }: {
    calculatePosition: typeof project;
    children: ReactNode;
  }) => {
    project = calculatePosition;
    return children;
  },
}));

const reduced = vi.hoisted(() => vi.fn());
vi.mock('../use-prefers-reduced-motion', () => ({ prefersReducedMotion: reduced }));

test.each([false, true])(
  'the marker ripples once per visible country only when motion is allowed (reduce=%s)',
  (reduce) => {
    reduced.mockReturnValue(reduce);
    const animate = vi.fn();
    const props = {
      byIsoRings,
      index,
      allowCentreLabel: true,
      hoverable: true,
      hoverRef: { current: NO_HOVER_POINTER },
      pickRef: { current: null },
      onHoverChange: vi.fn(),
    };
    const [first, second, large] = ['hk', 'sg', 'cn'];
    const view = render(<CountryNameLabel {...props} selectedCode={first} />);
    const marker = view.container.querySelector<HTMLElement>('[aria-hidden="true"]')!;
    Object.defineProperty(marker.firstElementChild, 'animate', { value: animate });
    function show(code: string) {
      camera.position.copy(namedEntry(code, byIsoRings)!.anchor).multiplyScalar(3.5);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      view.rerender(<CountryNameLabel {...props} selectedCode={code} />);
      project(null, camera, viewport);
      project(null, camera, viewport);
    }
    show(first);
    expect(marker.hidden).toBe(false);
    expect(animate).toHaveBeenCalledTimes(reduce ? 0 : 1);
    camera.position.negate();
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    project(null, camera, viewport);
    expect(marker.hidden).toBe(true);
    expect(view.getByTestId('country-name-label').style.visibility).toBe('visible');
    show(first);
    expect(marker.hidden).toBe(false);
    expect(animate).toHaveBeenCalledTimes(reduce ? 0 : 1);
    show(second);
    expect(animate).toHaveBeenCalledTimes(reduce ? 0 : 2);
    show(large);
    expect(marker.hidden).toBe(true);
    expect(animate).toHaveBeenCalledTimes(reduce ? 0 : 2);
  },
);
