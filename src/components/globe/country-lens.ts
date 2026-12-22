import { type Material, Vector3 } from 'three';

import { defaults, touchDefaults, tuning } from './phone-tuning';
import type { Emphasis } from './spin-gesture';

// The magnifying lens over the centre of the globe. It remaps each point's angular
// distance from the lens axis, so the country at the centre spreads and its
// neighbours compress into a ring, while every point stays on the sphere.

const DEG = Math.PI / 180;

// Every value below is provisional until tuned on a device.
// The linear gain at the lens axis while a drag promises a country.
export const LENS_DRAG_MAGNIFY = defaults.drag;
export const LENS_TOUCH_MAGNIFY = touchDefaults.drag;
// The gain on the selected country at rest, kept clearly weaker than the drag gain so
// "you are here" never reads as a promise.
export const LENS_REST_MAGNIFY = defaults.rest;
// The angle from the axis where the lens ends. A smaller lens keeps more of the gain
// on the centred country than on its neighbours.
export const LENS_RADIUS = defaults.radius * DEG;
// How long the gain takes to rise and to fall.
export const LENS_RAMP_IN_MS = defaults.rampIn;
export const LENS_RAMP_OUT_MS = defaults.rampOut;

// The gain the lens heads for. Reduced motion asks for no distortion, so the lens
// stays off while the label and the fill keep naming the country.
export function lensTarget(
  emphasis: Emphasis['kind'],
  reducedMotion: boolean,
  coarsePointer = false,
): number {
  if (reducedMotion || emphasis === 'off') return 1;
  if (emphasis === 'preview') return LENS_DRAG_MAGNIFY;
  const { active, values } = tuning.getState();
  if (emphasis === 'rest') return values.rest;
  return !active && coarsePointer ? LENS_TOUCH_MAGNIFY : values.drag;
}

// The magnified angular distance for a point `theta` radians off the axis. The
// quadratic falloff keeps the axis and the lens edge in place, makes the slope at
// the axis exactly `magnification`, and meets the unlensed globe with a matching
// slope; it stays fold-free below a magnification of 4. `LENS_GLSL` mirrors this
// by hand, so the two change together.
export function magnifiedAngle(theta: number, magnification: number): number {
  if (theta >= lensUniforms.uLensRadius.value) return theta;
  const u = 1 - theta / lensUniforms.uLensRadius.value;
  return theta * (1 + (magnification - 1) * u * u);
}

// The angle a drawn point sat at before the lens moved it, so a cursor over magnified
// land reads the land it sees. Bisection, since `magnifiedAngle` only ever rises.
export function unmagnifiedAngle(drawn: number, magnification: number): number {
  if (drawn >= lensUniforms.uLensRadius.value || magnification === 1) return drawn;
  let lo = 0;
  let hi = lensUniforms.uLensRadius.value;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (magnifiedAngle(mid, magnification) < drawn) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Writes into `out` where the lens draws the unit-sphere `point`, so a label placed
// on the CPU sits on the same magnified land the shader draws.
export function lensPoint(
  out: Vector3,
  point: Vector3,
  axis: Vector3,
  magnification: number,
): Vector3 {
  if (magnification === 1) return out.copy(point);
  return movedAlongAxis(out, point, axis, (theta) => magnifiedAngle(theta, magnification));
}

// Writes into `out` the point `point` becomes when its angle from `axis` is remapped,
// keeping its great circle through the axis and its distance from the centre. `out`
// may be `point` itself.
function movedAlongAxis(
  out: Vector3,
  point: Vector3,
  axis: Vector3,
  remap: (theta: number) => number,
): Vector3 {
  const r = point.length();
  const c = Math.min(1, Math.max(-1, point.dot(axis) / r));
  const theta = Math.acos(c);
  const s = Math.sin(theta);
  if (theta >= lensUniforms.uLensRadius.value || s < 1e-4) return out.copy(point);
  const moved = remap(theta);
  // The unit tangent from the axis toward the point, along their great circle.
  const tangent = point.clone().divideScalar(r).addScaledVector(axis, -c).divideScalar(s);
  return out
    .copy(axis)
    .multiplyScalar(Math.cos(moved))
    .addScaledVector(tangent, Math.sin(moved))
    .multiplyScalar(r);
}

// Writes into `out` the unit-sphere point the lens drew at `drawn`, inverting `lensPoint`.
export function unlensPoint(
  out: Vector3,
  drawn: Vector3,
  axis: Vector3,
  magnification: number,
): Vector3 {
  if (magnification === 1) return out.copy(drawn);
  return movedAlongAxis(out, drawn, axis, (theta) => unmagnifiedAngle(theta, magnification));
}

// Moves `current` toward `target` over about `durationMs`, independent of frame
// rate. The approach is exponential, so an interrupted ramp turns without a corner;
// three time constants cover 95% of the distance, which is what the duration means.
export function rampToward(
  current: number,
  target: number,
  durationMs: number,
  dtSeconds: number,
): number {
  if (durationMs <= 0) return target;
  const k = 3 / (durationMs / 1000);
  return target + (current - target) * Math.exp(-k * dtSeconds);
}

// One uniform set shared by every lensed layer, so the fills and the outlines bend
// together rather than a frame or a value apart.
export const lensUniforms = {
  uLensAxis: { value: new Vector3(0, 0, 1) },
  uLensMagnify: { value: 1 },
  uLensRadius: { value: LENS_RADIUS },
  uLensCosRadius: { value: Math.cos(LENS_RADIUS) },
};

tuning.subscribe(({ values }, previous) => {
  if (values.radius === previous.values.radius) return;
  lensUniforms.uLensRadius.value = values.radius * DEG;
  lensUniforms.uLensCosRadius.value = Math.cos(lensUniforms.uLensRadius.value);
});

const LENS_GLSL = /* glsl */ `
uniform vec3 uLensAxis;
uniform float uLensMagnify;
uniform float uLensRadius;
uniform float uLensCosRadius;

vec3 lensApply(vec3 p) {
  float r = length(p);
  if (r < 1e-6 || uLensMagnify == 1.0) return p;
  vec3 n = p / r;
  float c = clamp(dot(n, uLensAxis), -1.0, 1.0);
  // Most vertices lie outside the lens, so they leave before any trigonometry.
  if (c <= uLensCosRadius) return p;
  float theta = acos(c);
  float s = sin(theta);
  // On the axis there is no direction to push toward, and the point stays put anyway.
  if (theta >= uLensRadius || s < 1e-4) return p;
  float u = 1.0 - theta / uLensRadius;
  float thetaOut = theta * (1.0 + (uLensMagnify - 1.0) * u * u);
  vec3 tangent = (n - uLensAxis * c) / s;
  return (uLensAxis * cos(thetaOut) + tangent * sin(thetaOut)) * r;
}
`;

const patched = new WeakSet<Material>();

// Injects the lens into a material's vertex stage. Safe to call on every update:
// the WeakSet compiles the patch once per material, and the cache key stops three
// from reusing a program compiled before it.
export function patchLens(material: Material): void {
  if (patched.has(material)) return;
  patched.add(material);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLensAxis = lensUniforms.uLensAxis;
    shader.uniforms.uLensMagnify = lensUniforms.uLensMagnify;
    shader.uniforms.uLensRadius = lensUniforms.uLensRadius;
    shader.uniforms.uLensCosRadius = lensUniforms.uLensCosRadius;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${LENS_GLSL}`)
      .replace('#include <begin_vertex>', 'vec3 transformed = lensApply( position );');
  };
  material.customProgramCacheKey = () => 'sounds-abroad-lens';
  material.needsUpdate = true;
}

// Ref form, for layers that do not hold their material in a ref. R3F's `onUpdate`
// cannot do this: it fires only when a prop changes on an attached instance.
export function patchLensRef(material: Material | null): void {
  if (material) patchLens(material);
}
