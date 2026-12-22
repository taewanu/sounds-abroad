import { type Camera, Quaternion, Vector3 } from 'three';

import { createSnowCap } from './snow-cap';

export function isSnowSeason(month: number) {
  return month === 11 || month === 0 || month === 1;
}

// Depth is measured from the globe's centre toward the camera, in globe radii.
const layers = [
  { count: 640, z: -3, spread: 1.8, speed: 0.11, wind: -0.028, size: 0.011, opacity: 0.44 },
  { count: 780, z: 0.205, spread: 0.3, speed: 0.235, wind: 0.052, size: 0.016, opacity: 0.93 },
  { count: 156, z: 1.1, spread: 0.65, speed: 0.18, wind: -0.065, size: 0.023, opacity: 0.83 },
  { count: 26, z: 2.04, spread: 0.72, speed: 0.25, wind: 0.095, size: 0.046, opacity: 0.33 },
];

interface Flake {
  position: Vector3;
  velocity: Vector3;
  state: 'falling' | 'resting' | 'loose';
  meltAt: number;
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
    if (p.lengthSq() < 1) {
      p.normalize();
      velocity.addScaledVector(p, -1.28 * Math.min(0, velocity.dot(p)));
    }
    return;
  }

  const flutter = Math.sin(time * (1.4 + grip) + flake.phase);
  p.x += (flake.wind + 0.075 * flutter) * dt;
  p.y -= flake.speed * dt;
  if (p.lengthSq() > 1) return;

  p.normalize();
  if (p.y > 0.72 + grip * 0.16 && spin < 0.35) {
    flake.state = 'resting';
    // Return settled flakes to the snowfall so the middle layer never empties.
    flake.meltAt = time + 16 + 18 * grip;
  } else {
    velocity.set(flake.wind, -flake.speed, 0);
    flake.state = 'loose';
  }
}

export function createSnowfall(extraPoints = 0) {
  const flakes = makeSnow();
  const cap = createSnowCap();
  const capacity = flakes.length + extraPoints;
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
    axis.copy(airflow).normalize();

    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      const p = f.position;
      const belowView = p.y < -(distance - p.z) / scale - 0.08;
      if (first || belowView || time >= f.meltAt || p.z > distance - 0.5) {
        const h = (distance - f.depth) / scale + 0.08;
        const w = h * aspect + 0.08;
        // Stagger re-entry after a spin releases many flakes together.
        const y = first ? (Math.random() * 2 - 1) * h : h + Math.random() * 0.9;
        p.set((Math.random() * 2 - 1) * w, y, f.depth);
        f.size = f.baseSize;
        f.state = 'falling';
        f.meltAt = Infinity;
        if (first && p.lengthSq() < 1) p.y = Math.sqrt(1 - p.x * p.x - p.z * p.z);
      }
      if (f.state !== 'resting' && swirl > 0.005) {
        const coupling = Math.max(0, 1 - (p.length() - 1) / 1.25);
        const drift = f.state === 'loose' ? 0.45 : 0.65 + 0.7 * f.grip;
        p.applyAxisAngle(axis, swirl * dt * coupling * drift);
        if (f.state === 'falling' && f.grip < 0.4) {
          p.y += swirl * dt * coupling * (0.4 - f.grip);
        }
      }
      if (f.state === 'falling') {
        const edge = ((distance - p.z) / scale + 0.08) * aspect + 0.08;
        if (Math.abs(p.x) > edge) p.x = -Math.sign(p.x) * edge;
      }
      advanceSnow(f, rotation, spin, time, dt, delta);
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
  return { cap, positions, details, material: { uniforms }, update, flakes };
}
