import { useFrame } from '@react-three/fiber';

import { useCoarsePointer } from '../use-coarse-pointer';
import {
  LENS_RAMP_IN_MS,
  LENS_RAMP_OUT_MS,
  lensTarget,
  lensUniforms,
  rampToward,
} from './country-lens';
import { motionPreview } from './motion-spin';
import type { Emphasis } from './spin-gesture';

const MOTION_ZOOM = 1.35;
const MOTION_ZOOM_MS = 350;

function ease(current: number, target: number, duration: number, dt: number) {
  const next = rampToward(current, target, duration, dt);
  return Math.abs(next - target) < 1e-3 ? target : next;
}

interface LensDriverProps {
  emphasis: Emphasis['kind'];
  reducedMotion: boolean;
}

// Run after the spin controls so the lens follows the current camera.
export function LensDriver({ emphasis, reducedMotion }: LensDriverProps) {
  const coarsePointer = useCoarsePointer();
  useFrame(({ camera }, dt) => {
    const { uLensAxis, uLensMagnify } = lensUniforms;
    const motion = motionPreview.frame !== null;
    const zoom =
      motion && !reducedMotion
        ? ease(camera.zoom, emphasis === 'motion' ? MOTION_ZOOM : 1, MOTION_ZOOM_MS, dt)
        : 1;
    if (camera.zoom !== zoom) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
    }

    const target = lensTarget(emphasis, reducedMotion, coarsePointer);
    const current = uLensMagnify.value;
    uLensMagnify.value =
      motion || reducedMotion
        ? 1
        : ease(current, target, target > current ? LENS_RAMP_IN_MS : LENS_RAMP_OUT_MS, dt);
    uLensAxis.value.copy(camera.position).normalize();
  });

  return null;
}
