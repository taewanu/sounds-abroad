import { useFrame } from '@react-three/fiber';

import { useCoarsePointer } from '../use-coarse-pointer';
import { lensTarget, lensUniforms, rampToward } from './country-lens';
import { tuning } from './phone-tuning';
import type { Emphasis } from './spin-gesture';

// Under this gap the ramp lands on its target, so a lens switched off ends at a gain of
// exactly 1 and the shader skips it.
const LAND_GAP = 1e-3;

interface LensDriverProps {
  emphasis: Emphasis['kind'];
  reducedMotion: boolean;
}

// Ramps the lens gain toward what the emphasis asks for and aims the lens at the
// centre of the view. Mounted after the spin controls, so it reads this frame's
// camera rather than the last one's.
export function LensDriver({ emphasis, reducedMotion }: LensDriverProps) {
  const coarsePointer = useCoarsePointer();
  useFrame(({ camera }, dt) => {
    const { uLensAxis, uLensMagnify } = lensUniforms;
    const target = lensTarget(emphasis, reducedMotion, coarsePointer);
    const current = uLensMagnify.value;
    const { rampIn, rampOut } = tuning.getState().values;
    const next = rampToward(current, target, target > current ? rampIn : rampOut, dt);
    // Reduced motion cuts straight to no distortion rather than easing out of it.
    uLensMagnify.value = reducedMotion || Math.abs(next - target) < LAND_GAP ? target : next;
    uLensAxis.value.copy(camera.position).normalize();
  });

  return null;
}
