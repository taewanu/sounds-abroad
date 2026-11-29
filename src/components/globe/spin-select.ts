import type { Camera } from 'three';
import { Raycaster, Sphere, Vector2, Vector3 } from 'three';

import { COUNTRIES } from '@/lib/countries';
import { countryAt, type IndexedCountry } from '@/lib/country-at-point';
import { weightedDraw } from '@/lib/fairness-draw';

import type { Point } from './tap-detect';

const DEG = Math.PI / 180;
const GLOBE = new Sphere(new Vector3(), 1);

// Only a mouse or pen moving with no button held hovers: a finger cannot point
// without pressing, and a held button is a drag.
export function isHoverMove(e: Pick<PointerEvent, 'pointerType' | 'buttons'>): boolean {
  return e.pointerType !== 'touch' && e.buttons === 0;
}

// A click-step leaves the cursor resting on other land, so after a press the selected
// country keeps the name until the pointer moves this many screen pixels from the press.
export const STEP_NAME_HOLD_PX = 24;

export interface HoverPointer {
  // Canvas point of a hovering mouse or pen; null while nothing hovers.
  cursor: Point | null;
  // Canvas point of the last press, kept only while the selected country holds the name.
  pressedAt: Point | null;
}

export type HoverPointerEvent =
  | { type: 'down'; at: Point }
  | ({ type: 'move'; at: Point } & Pick<PointerEvent, 'pointerType' | 'buttons'>)
  | { type: 'leave' };

export function nextHoverPointer(state: HoverPointer, event: HoverPointerEvent): HoverPointer {
  switch (event.type) {
    // A press starts a step or a spin, which turns the globe under a still cursor.
    case 'down':
      return { cursor: null, pressedAt: event.at };
    case 'leave':
      return { cursor: null, pressedAt: null };
    case 'move': {
      const { pressedAt } = state;
      const held =
        pressedAt !== null &&
        Math.hypot(event.at.x - pressedAt.x, event.at.y - pressedAt.y) <= STEP_NAME_HOLD_PX;
      return {
        cursor: isHoverMove(event) ? event.at : state.cursor,
        pressedAt: held ? pressedAt : null,
      };
    }
  }
}

// The charted country whose outline lies under a cursor at canvas point (x, y),
// or null when the cursor is off the globe, over ocean, or over uncharted land.
export function pickHoverCountry(
  camera: Camera,
  width: number,
  height: number,
  x: number,
  y: number,
  index: readonly IndexedCountry[],
): string | null {
  const raycaster = new Raycaster();
  raycaster.setFromCamera(new Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), camera);
  const hit = raycaster.ray.intersectSphere(GLOBE, new Vector3());
  if (!hit) return null;
  // Inverts latLonToVec3; the clamp guards asin against a hit a rounding error off the unit sphere.
  return countryAt(index, {
    lat: Math.asin(Math.min(1, Math.max(-1, hit.y))) / DEG,
    lon: Math.atan2(hit.x, hit.z) / DEG,
  });
}

export interface PoolEntry {
  code: string;
  // Angular distance (radians) from the rest direction; 0 means dead centre.
  angle: number;
}

// Countries ranked by how closely they face the rest direction (el, az in
// radians), nearest first, capped at `n`, each tagged with its angular
// distance. This is the fling's candidate pool: geography narrows the choice
// to a neighbourhood, and the distance lets fairness pick only within a genuine
// cluster instead of across open water.
export function rankNearest(el: number, az: number, n: number): PoolEntry[] {
  const cx = Math.cos(el) * Math.sin(az);
  const cy = Math.sin(el);
  const cz = Math.cos(el) * Math.cos(az);
  return COUNTRIES.map((c) => {
    const lat = c.lat * DEG;
    const lon = c.lon * DEG;
    const dot =
      Math.cos(lat) * Math.sin(lon) * cx + Math.sin(lat) * cy + Math.cos(lat) * Math.cos(lon) * cz;
    // dot is cos(angle) for unit vectors; clamp guards acos against fp drift.
    return { code: c.code, angle: Math.acos(Math.min(1, Math.max(-1, dot))) };
  })
    .sort((a, b) => a.angle - b.angle)
    .slice(0, n);
}

const SNAP_POOL = 10; // candidate countries near the rest point for a fair snap
// Past this angle (radians) from the rest direction a country is across open
// water, not a near neighbour. Beyond it fairness has no genuine cluster to
// randomise over, so the snap takes the single nearest and never lurches across
// an ocean to the far shore.
const SNAP_NEAR = 18 * DEG;

// Fling target. Fairness off: the literal nearest country to the rest direction.
// Fairness on: a deck-weighted draw from the nearest pool, so a small country
// wedged between big neighbours still gets its turn. Randomness enters here via
// `rng` (defaults to Math.random), injected so the fair path stays testable too.
export function pickSnapCountry(
  el: number,
  az: number,
  visited: ReadonlySet<string>,
  fair: boolean,
  rng: () => number = Math.random,
): string {
  const ranked = rankNearest(el, az, SNAP_POOL);
  if (!fair) return ranked[0].code;

  // Fairness only randomises within a genuine neighbourhood. Over open water
  // nothing sits within SNAP_NEAR, so the pool would straddle both shores;
  // there we take the single nearest for a predictable in-place landing rather
  // than a random lurch to the far coast.
  const near = ranked.filter((e) => e.angle <= SNAP_NEAR);
  if (near.length === 0) return ranked[0].code;
  return weightedDraw(
    near.map((e) => e.code),
    visited,
    rng(),
  );
}

// Step sweep resolution: a coarser one skips small neighbours, while this one
// misses only a cell that the row crosses for less than its width.
export const STEP_SWEEP = 0.1 * DEG;

// A step sweeps from (el, az) along that latitude toward `dir` (-1 west, 1 east)
// until the nearest country changes, and returns that country with the azimuth
// where the sweep entered it so the next step continues the same row.
export function pickStep(el: number, az: number, dir: 1 | -1): { code: string; az: number } {
  const from = rankNearest(el, az, 1)[0].code;
  for (let offset = STEP_SWEEP; offset < 2 * Math.PI; offset += STEP_SWEEP) {
    const at = az + dir * offset;
    const code = rankNearest(el, at, 1)[0].code;
    if (code !== from) return { code, az: at };
  }
  return { code: from, az };
}
