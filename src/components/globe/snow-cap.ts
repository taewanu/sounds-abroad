import type { Vector3 } from 'three';

const sections = 160;
const arc = 0.92;
const step = (2 * arc) / sections;
// Frontward depth, fraction across the band, and linear RGB tint.
const profile = [
  [0, 0, 1, 1, 1],
  [0.4, 0.12, 0.95, 0.98, 1],
  [0.7, 0.38, 0.79, 0.92, 1],
  [0.9, 0.7, 0.48, 0.7, 0.98],
  [1, 0.9, 0.19, 0.39, 0.65],
  [1, 1, 0.06, 0.15, 0.27],
];

export function createSnowCap() {
  const areas = new Float32Array(sections + 1);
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

  // Spread a flake's disc area over the rim with weights that sum to one.
  function add(position: Vector3, diameter: number, distance: number) {
    const centre = (Math.atan2(position.x, position.y) + arc) / step;
    const radius = (diameter * Math.sqrt(distance * distance - 1)) / (2 * (distance - position.z));
    const area = Math.PI * radius * radius;
    const start = Math.floor(centre) - 4;
    for (let i = start; i < start + 10; i++) {
      areas[i] += (area * (1 + Math.cos(((i - centre) * Math.PI) / 5))) / 10;
    }
  }

  // Read the last complete surface so flakes landing together see the same slope.
  function heightAt(angle: number) {
    return heights[Math.round((angle + arc) / step)] ?? 0;
  }

  function update(distance: number) {
    const tangent = 1 / distance;
    const projection = Math.sqrt(distance * distance - 1);
    for (let i = 0; i <= sections; i++) {
      const angle = i * step - arc;
      // The projected annular sector has the same area as its deposited flakes.
      const thickness = areas[i] / Math.sin(step);
      const inner = Math.max(0, 1 - thickness / 2);
      const outer = Math.sqrt(inner * inner + 2 * thickness);
      heights[i] = outer - 1;
      const chord = Math.sqrt(1 - inner * inner);
      const surface = (1 + distance * chord) / (distance + chord);
      for (let j = 0; j < profile.length; j++) {
        const [depth, fraction] = profile[j];
        const z = tangent + depth * (surface - tangent);
        const r = ((outer + (inner - outer) * fraction) * (distance - z)) / projection;
        const k = (i * profile.length + j) * 3;
        positions[k] = r * Math.sin(angle);
        positions[k + 1] = r * Math.cos(angle);
        positions[k + 2] = z;
      }
    }
    areas.fill(0);
  }
  return { add, update, heightAt, positions, colors, indices: new Uint16Array(indices) };
}
