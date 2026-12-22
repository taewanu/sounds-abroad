import type { Vector3 } from 'three';

const sections = 160;
const arc = 0.92;
// Each row sweeps the rim at a given angle, relative height and linear RGB tint.
const profile = [
  [0.09, -0.005, 0.86, 0.94, 1],
  [0.21, 0.8, 0.95, 0.98, 1],
  [0.31, 1, 1, 1, 1],
  [0.4, 0.89, 0.79, 0.92, 1],
  [0.49, 0.72, 0.48, 0.7, 0.98],
  [0.54, 0.38, 0.19, 0.39, 0.65],
  [0.56, -0.005, 0.06, 0.15, 0.27],
];

export function createSnowCap() {
  const heights = new Float32Array(sections + 1);
  const positions = new Float32Array((sections + 1) * profile.length * 3);
  const colors = new Float32Array(positions.length);
  const indices: number[] = [];
  for (let i = 0; i <= sections; i++) {
    for (let j = 0; j < profile.length; j++) {
      const k = i * profile.length + j;
      colors.set(profile[j].slice(2), k * 3);
      if (i === sections || j === profile.length - 1) continue;
      const next = k + profile.length;
      indices.push(k, k + 1, next, next, k + 1, next + 1);
    }
  }

  // Spread each deposit across neighbouring sections so isolated flakes form rounded mounds.
  function add(position: Vector3, weight: number) {
    const centre = ((Math.atan2(position.x, position.y) / arc + 1) * sections) / 2;
    const visible = Math.max(0, 1 - Math.abs(position.z - 0.3) / 0.36);
    for (let i = Math.max(0, Math.ceil(centre - 5)); i <= Math.min(sections, centre + 5); i++) {
      const t = (i - centre) / 5;
      heights[i] += weight * visible * (1 - t * t) ** 2;
    }
  }

  function update() {
    for (let i = 0; i <= sections; i++) {
      const angle = arc * ((2 * i) / sections - 1);
      const coverage = 1 - Math.exp(-heights[i] * 0.24);
      const thickness =
        coverage * (0.049 + 0.006 * Math.sin(angle * 32) + 0.002 * Math.cos(i * 2.4));
      for (let j = 0; j < profile.length; j++) {
        const [latitude, rise] = profile[j];
        const tilt = 0.29 + (latitude - 0.29) * coverage * (1 + 0.14 * Math.sin(angle * 28));
        const radius = 0.994 + rise * thickness;
        const r = Math.cos(tilt) * radius;
        const k = (i * profile.length + j) * 3;
        positions[k] = r * Math.sin(angle);
        positions[k + 1] = r * Math.cos(angle);
        positions[k + 2] = radius * Math.sin(tilt);
      }
    }
    heights.fill(0);
  }
  return { add, update, positions, colors, indices: new Uint16Array(indices) };
}
