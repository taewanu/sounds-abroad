import { useFrame } from '@react-three/fiber';

import {
  LENS_RAMP_IN_MS,
  LENS_RAMP_OUT_MS,
  lensTarget,
  lensUniforms,
  rampToward,
} from './country-lens';
import type { Emphasis } from './spin-gesture';

// Under this gap the ramp lands on its target, so a lens at rest runs no distortion.
const SNAP = 1e-3;

interface LensDriverProps {
  emphasis: Emphasis['kind'];
  reducedMotion: boolean;
}

// Ramps the lens gain toward what the emphasis asks for and aims the lens at the
// centre of the view. Mounted after the spin controls, so it reads this frame's
// camera rather than the last one's.
export function LensDriver({ emphasis, reducedMotion }: LensDriverProps) {
  useFrame(({ camera }, dt) => {
    const { uLensAxis, uLensMagnify } = lensUniforms;
    const target = lensTarget(emphasis, reducedMotion);
    const current = uLensMagnify.value;
    const next = rampToward(
      current,
      target,
      target > current ? LENS_RAMP_IN_MS : LENS_RAMP_OUT_MS,
      dt,
    );
    // Reduced motion cuts straight to no distortion rather than easing out of it.
    uLensMagnify.value = reducedMotion || Math.abs(next - target) < SNAP ? target : next;
    uLensAxis.value.copy(camera.position).normalize();
  });

  return null;
}
