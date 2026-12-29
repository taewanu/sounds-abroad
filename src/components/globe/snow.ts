import { type Camera, Quaternion, Vector3 } from 'three';

import { BASE_DISTANCE } from './camera-fit';
import { createSnowCap } from './snow-cap';

export function isSnowSeason(month: number) {
  return month === 11 || month === 0 || month === 1;
}

// Depth is measured from the globe's centre toward the camera, in globe radii.
const foreground = {
  count: 26,
  z: 2.04,
  spread: 0.72,
  speed: 0.25,
  wind: 0.095,
  size: 0.046,
  opacity: 0.33,
};
const layers = [
  { count: 640, z: -3, spread: 1.8, speed: 0.11, wind: -0.028, size: 0.011, opacity: 0.44 },
  { count: 780, z: 0.205, spread: 0.3, speed: 0.235, wind: 0.052, size: 0.016, opacity: 0.93 },
  { count: 156, z: 1.1, spread: 0.65, speed: 0.18, wind: -0.065, size: 0.023, opacity: 0.83 },
  foreground,
];

interface Flake {
  position: Vector3;
  velocity: Vector3;
  state: 'falling' | 'resting' | 'loose' | 'caught';
  meltAt: number;
  previousY: number;
  depth: number;
  wind: number;
  speed: number;
  size: number;
  baseSize: number;
  opacity: number;
  shape: number;
  phase: number;
  grip: number;
}

function makeSnow() {
  return layers.flatMap((layer, band) =>
    Array.from({ length: layer.count }, (): Flake => {
      const depth = layer.z + Math.random() * layer.spread;
      const seed = Math.random();
      const size = layer.size * (0.55 + seed * 0.9) * 0.8;
      return {
        position: new Vector3(),
        velocity: new Vector3(),
        state: 'falling',
        meltAt: Infinity,
        previousY: 0,
        depth,
        wind: layer.wind,
        speed: layer.speed * (0.7 + Math.random() * 0.6),
        size,
        baseSize: size,
        opacity: layer.opacity * (0.6 + Math.random() * 0.4),
        shape: band === 2 && seed < 0.5 ? 1 : band,
        phase: Math.random() * 2 * Math.PI,
        grip: Math.random(),
      };
    }),
  );
}

function advanceSnow(
  flake: Flake,
  rotation: Quaternion,
  spin: number,
  time: number,
  dt: number,
  elapsed: number,
  cap: ReturnType<typeof createSnowCap>,
) {
  const { position: p, velocity, grip } = flake;
  if (flake.state === 'resting') {
    velocity.copy(p).negate();
    p.applyQuaternion(rotation);
    if (p.y > 0.68 && spin < 0.35 + grip * 1.9) return;
    flake.meltAt = Infinity;
    // Loose powder lifts above the rim while heavier clumps follow the surface.
    velocity
      .add(p)
      .divideScalar(elapsed)
      .clampLength(0, 2)
      .addScaledVector(p, 0.12 + grip * 0.24);
    velocity.y += Math.min(1.15, spin * 0.8) * (1 - grip) ** 2;
    flake.state = 'loose';
  }
  if (flake.state === 'loose') {
    velocity.y -= 2.8 * dt;
    p.addScaledVector(velocity, dt);
    const support = 1 + cap.heightAt(Math.atan2(p.x, p.y)) + flake.size / 2;
    if (p.lengthSq() < support * support) {
      p.normalize();
      // Soft impacts roll along the pile while faster ones bounce.
      const impact = Math.max(0, -velocity.dot(p));
      velocity.addScaledVector(p, impact * (impact > 0.35 ? 1.28 : 1));
      if (impact > 0) velocity.multiplyScalar(Math.exp(-0.65 * dt));
      p.multiplyScalar(support);
    }
    return;
  }

  const flutter = Math.sin(time * (1.4 + grip) + flake.phase);
  p.x += (flake.wind + 0.075 * flutter) * dt;
  p.y -= flake.speed * dt;
  if (p.lengthSq() > 1.25) return;

  const angle = Math.atan2(p.x, p.y);
  const height = cap.heightAt(angle);
  if (p.lengthSq() > (1 + height + flake.size / 2) ** 2) return;

  // A steeper or deeper drift needs more friction to hold fresh powder.
  const gradient = (cap.heightAt(angle + 0.035) - cap.heightAt(angle - 0.035)) / 0.07;
  const downhill = Math.sin(angle) - gradient * Math.cos(angle);
  p.normalize();
  if (p.y > 0.71 && spin < 0.35 && Math.abs(downhill) + height * 16 < 0.48 + grip * 0.43) {
    flake.state = 'resting';
    // Return settled flakes to the snowfall so the middle layer never empties.
    flake.meltAt = time + 16 + 18 * grip;
  } else {
    velocity.set(flake.wind, -flake.speed, 0);
    if (p.y > 0 && height > 0) {
      const slide = downhill * 0.45;
      velocity.x += p.y * slide;
      velocity.y -= p.x * slide;
      p.multiplyScalar(1 + height);
    }
    flake.state = 'loose';
  }
}

export function createSnowfall() {
  const flakes = makeSnow();
  const cap = createSnowCap();
  const capacity = flakes.length;
  const positions = new Float32Array(capacity * 3);
  const details = new Float32Array(capacity * 4);
  flakes.forEach((f, i) => {
    details[4 * i + 3] = f.phase;
  });
  const uniforms = { time: { value: 0 }, pixels: { value: 0 } };
  const rotation = new Quaternion();
  const previous = new Quaternion();
  const airflow = new Vector3();
  const axis = new Vector3();
  const screenNormal = new Vector3(0, 0, 1);

  function update(camera: Camera, pixels: number, delta: number) {
    const distance = camera.position.length();
    const scale = camera.projectionMatrix.elements[5];
    const aspect = scale / camera.projectionMatrix.elements[0];
    const dt = Math.min(delta, 0.05);

    const first = uniforms.time.value === 0;
    const time = (uniforms.time.value += dt);
    uniforms.pixels.value = (pixels * scale) / 2;

    // Invert the camera orbit to get the spin seen by the listener.
    rotation.copy(camera.quaternion).invert().multiply(previous);
    const spin = first ? 0 : (2 * Math.acos(Math.min(1, Math.abs(rotation.w)))) / delta;
    previous.copy(camera.quaternion);

    // Keep the shortest rotation across the camera seam and let the wake outlast a flick.
    airflow.multiplyScalar(Math.exp(-2.1 * dt));
    if (spin > 0.001) {
      axis.set(rotation.x, rotation.y, rotation.z).normalize();
      if (rotation.w < 0) axis.negate();
      // Tilt the flow so snow above the rim sweeps in the direction of the drag.
      axis.z = 0.2 * axis.z - 0.8 * axis.y - 0.3 * axis.x;
      airflow.addScaledVector(axis, Math.min(spin, 12) * dt * 2.8).clampLength(0, 4);
    }
    const swirl = airflow.length();
    const breeze = 0.04 * swirl + 0.065 * Math.min(spin, 12);
    axis.copy(airflow).normalize();

    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      const p = f.position;
      let spawnDepth = f.depth;
      if (f.depth >= foreground.z) {
        spawnDepth += distance - BASE_DISTANCE;
        if (f.state === 'falling') p.z = spawnDepth;
      }
      const belowView = p.y < -(distance - p.z) / scale - 0.08;
      if (first || f.state === 'caught' || belowView || time >= f.meltAt || p.z > distance - 0.5) {
        const h = (distance - spawnDepth) / scale + 0.08;
        const w = h * aspect + 0.08;
        // Stagger re-entry after a spin releases many flakes together.
        const y = first ? (Math.random() * 2 - 1) * h : h + Math.random() * 0.9;
        p.set((Math.random() * 2 - 1) * w, y, spawnDepth);
        f.size = f.baseSize;
        f.state = 'falling';
        f.meltAt = Infinity;
        if (first && p.lengthSq() < 1) p.y = Math.sqrt(1 - p.x * p.x - p.z * p.z);
      }
      f.previousY = p.y / (distance - p.z);
      if (f.state !== 'resting' && swirl > 0.005) {
        const radius = p.length();
        const gap = Math.max(0, radius - 1);
        // The strongest flow follows the globe's rim, between the foreground and distant snow.
        const depth = 1 / (1 + (p.z / 0.8) ** 4);
        const local = depth / (1 + (gap / 0.36) ** 6);
        const response = dt / (1 + 1.6 * gap + gap * gap);
        const turn = swirl * response * local;
        const drift = f.state === 'loose' ? 0.45 : 0.65 + 0.7 * f.grip;
        p.applyAxisAngle(axis, turn * drift);
        p.applyAxisAngle(screenNormal, axis.z * breeze * response * (1 - local));
        // Airborne flakes follow the inward flow, while ejected snow keeps its launch momentum.
        if (f.state === 'loose') {
          f.velocity.addScaledVector(p, (-1.6 * turn) / radius);
        } else {
          const pull = Math.min(gap, turn * drift * 0.65 * (1 - Math.exp(-9 * gap)));
          p.multiplyScalar(1 - pull / radius);
          if (f.grip < 0.4) p.y += turn * (0.4 - f.grip);
        }
      }
      if (f.state === 'falling') {
        const edge = ((distance - p.z) / scale + 0.08) * aspect + 0.08;
        if (Math.abs(p.x) > edge) p.x = -Math.sign(p.x) * edge;
      }
      advanceSnow(f, rotation, spin, time, dt, delta, cap);
      p.toArray(positions, 3 * i);
      const settled = f.state === 'resting';
      if (settled) {
        f.size = f.baseSize * Math.sqrt(Math.min(1, f.meltAt - time));
        cap.add(p, f.size, distance);
      }
      details[4 * i] = f.size;
      details[4 * i + 1] = settled ? 0 : f.opacity;
      details[4 * i + 2] = f.state === 'falling' ? f.shape : 4;
    }
    cap.update(distance);
  }
  return { cap, airflow, positions, details, material: { uniforms }, update, flakes };
}
