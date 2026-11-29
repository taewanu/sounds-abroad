import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Camera, PerspectiveCamera, Vector2, Vector3 } from 'three';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { expect, test } from 'vitest';

import { COUNTRIES } from '@/lib/countries';
import { indexCountryRings } from '@/lib/country-at-point';
import { countryLabelPoint } from '@/lib/country-label-point';
import { buildCountryOutlines } from '@/lib/country-outlines';
import { latLonToVec3 } from '@/lib/lat-lon-to-vec3';

import {
  type HoverPointer,
  type HoverPointerEvent,
  isHoverMove,
  nextHoverPointer,
  pickHoverCountry,
  pickSnapCountry,
  pickStep,
  rankNearest,
  STEP_NAME_HOLD_PX,
} from './spin-select';

const GLOBE_RADIUS = 3.5;
const DEG = Math.PI / 180;
// Past this angle from the camera direction, the unit globe's surface faces away from the camera.
const HORIZON = Math.acos(1 / GLOBE_RADIUS);
const SIZE = 600;
const OFF_LIMB_PX = 6;

const { byIsoRings } = buildCountryOutlines(
  JSON.parse(
    readFileSync(join(process.cwd(), 'public/data/countries-50m.json'), 'utf-8'),
  ) as Topology<{ countries: GeometryCollection }>,
);
const index = indexCountryRings(byIsoRings);

function directionOf(code: string): Vector3 {
  const country = COUNTRIES.find((c) => c.code === code);
  if (!country) throw new Error(`unknown country code: ${code}`);
  return latLonToVec3(country.lat, country.lon, 1).normalize();
}

// A camera looking at the globe centre from `direction`, with its matrices
// updated so projection math is valid.
function cameraFacing(direction: Vector3): PerspectiveCamera {
  const camera = new PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.copy(direction.clone().normalize().multiplyScalar(GLOBE_RADIUS));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return camera;
}

function tiltedFrom(code: string, angle: number): Vector3 {
  const centre = directionOf(code);
  const axis = new Vector3().crossVectors(centre, new Vector3(0, 1, 0)).normalize();
  return centre.applyAxisAngle(axis, angle);
}

function screenOf(code: string, camera: Camera): Vector2 {
  const ndc = directionOf(code).project(camera);
  return new Vector2(((ndc.x + 1) / 2) * SIZE, ((1 - ndc.y) / 2) * SIZE);
}

test.each(['mouse', 'pen'])('isHoverMove counts a %s moving with no button held', (pointerType) => {
  expect(isHoverMove({ pointerType, buttons: 0 })).toBe(true);
});

test('isHoverMove never counts touch input', () => {
  expect(isHoverMove({ pointerType: 'touch', buttons: 0 })).toBe(false);
  expect(isHoverMove({ pointerType: 'touch', buttons: 1 })).toBe(false);
});

test('isHoverMove does not count a mouse dragging with a button held', () => {
  expect(isHoverMove({ pointerType: 'mouse', buttons: 1 })).toBe(false);
});

const PRESS = { x: 300, y: 200 };
const IDLE: HoverPointer = { cursor: null, pressedAt: null };

function hover(at: { x: number; y: number }, pointerType = 'mouse'): HoverPointerEvent {
  return { type: 'move', at, pointerType, buttons: 0 };
}

function replay(events: HoverPointerEvent[]): HoverPointer {
  return events.reduce(nextHoverPointer, IDLE);
}

test('nextHoverPointer keeps the press hold while the mouse stays within the hold distance', () => {
  const nearby = { x: PRESS.x + STEP_NAME_HOLD_PX, y: PRESS.y };

  const state = replay([
    { type: 'down', at: PRESS },
    hover({ x: PRESS.x + 3, y: PRESS.y }),
    hover(nearby),
  ]);

  expect(state).toEqual({ cursor: nearby, pressedAt: PRESS });
});

test('nextHoverPointer drops the press hold once the mouse moves past the hold distance', () => {
  const away = { x: PRESS.x, y: PRESS.y + STEP_NAME_HOLD_PX + 1 };

  const state = replay([{ type: 'down', at: PRESS }, hover(away), hover(PRESS)]);

  expect(state).toEqual({ cursor: PRESS, pressedAt: null });
});

test('nextHoverPointer drops the press hold and the cursor when the pointer leaves the globe', () => {
  const state = replay([
    { type: 'down', at: PRESS },
    hover(PRESS),
    { type: 'leave' },
    hover(PRESS),
  ]);

  expect(state).toEqual({ cursor: PRESS, pressedAt: null });
});

test('nextHoverPointer measures the hold from the latest press', () => {
  const secondPress = { x: PRESS.x + STEP_NAME_HOLD_PX, y: PRESS.y };
  const pastFirst = { x: secondPress.x + STEP_NAME_HOLD_PX, y: PRESS.y };

  const state = replay([
    { type: 'down', at: PRESS },
    { type: 'down', at: secondPress },
    hover(pastFirst),
  ]);

  expect(state.pressedAt).toEqual(secondPress);
});

test('nextHoverPointer never tracks a touch as a hover cursor', () => {
  const state = replay([
    { type: 'down', at: PRESS },
    hover({ x: PRESS.x + 1, y: PRESS.y }, 'touch'),
    hover({ x: PRESS.x + STEP_NAME_HOLD_PX + 1, y: PRESS.y }, 'touch'),
  ]);

  expect(state.cursor).toBeNull();
});

test.each(COUNTRIES.map((c) => [c.code, c] as const))(
  'pickHoverCountry names the country whose label point is under the cursor (%s)',
  (_, country) => {
    const point = countryLabelPoint(byIsoRings.get(country.isoNum)!, country);
    const camera = cameraFacing(latLonToVec3(point.lat, point.lon));

    expect(pickHoverCountry(camera, SIZE, SIZE, SIZE / 2, SIZE / 2, index)).toBe(country.code);
  },
);

test('pickHoverCountry returns null when the cursor is over open ocean', () => {
  const camera = cameraFacing(latLonToVec3(0, -140));

  expect(pickHoverCountry(camera, SIZE, SIZE, SIZE / 2, SIZE / 2, index)).toBeNull();
});

test('pickHoverCountry returns null when the cursor is just off the globe beside a country', () => {
  const [country] = COUNTRIES;
  const camera = cameraFacing(tiltedFrom(country.code, HORIZON - DEG));
  const middle = new Vector2(SIZE / 2, SIZE / 2);
  const centre = screenOf(country.code, camera);
  const offGlobe = centre
    .clone()
    .sub(middle)
    .setLength(centre.distanceTo(middle) + OFF_LIMB_PX)
    .add(middle);

  expect(pickHoverCountry(camera, SIZE, SIZE, offGlobe.x, offGlobe.y, index)).toBeNull();
});

test('rankNearest ranks the country under the rest direction first', () => {
  const target = COUNTRIES[0];

  const pool = rankNearest(target.lat * DEG, target.lon * DEG, 10);

  expect(pool[0].code).toBe(target.code);
});

test('rankNearest caps the pool at n', () => {
  expect(rankNearest(0, 0, 10)).toHaveLength(10);
  expect(rankNearest(0, 0, 5)).toHaveLength(5);
});

test('pickSnapCountry returns the literal nearest country when fairness is off', () => {
  const target = COUNTRIES[0];

  const result = pickSnapCountry(target.lat * DEG, target.lon * DEG, new Set(), false);

  expect(result).toBe(target.code);
});

test('pickSnapCountry returns a country from the nearest pool when fairness is on', () => {
  const target = COUNTRIES[0];
  const el = target.lat * DEG;
  const az = target.lon * DEG;

  const result = pickSnapCountry(el, az, new Set(), true);

  expect(rankNearest(el, az, 10).map((e) => e.code)).toContain(result);
});

test('pickSnapCountry fair draw is deterministic under an injected rng', () => {
  // A dense region (the European cluster) keeps the whole pool inside the
  // fairness radius, so the injected draw maps linearly across all of it.
  const target = COUNTRIES.find((c) => c.code === 'de')!;
  const el = target.lat * DEG;
  const az = target.lon * DEG;
  const pool = rankNearest(el, az, 10).map((e) => e.code);

  // No visits → uniform weights, so r maps linearly across the pool.
  expect(pickSnapCountry(el, az, new Set(), true, () => 0)).toBe(pool[0]);
  expect(pickSnapCountry(el, az, new Set(), true, () => 0.95)).toBe(pool[9]);
});

test('over open water the fair snap holds the nearest country, never a far shore', () => {
  // A mid-ocean rest point: every country is well beyond the fairness radius,
  // so the pool straddles both coasts. The draw must collapse to the single
  // nearest rather than randomly lurching across to the far shore.
  const el = 10 * DEG;
  const az = -150 * DEG;
  const nearest = rankNearest(el, az, 10)[0].code;

  for (let r = 0; r < 1; r += 0.1) {
    expect(pickSnapCountry(el, az, new Set(), true, () => r)).toBe(nearest);
  }
});

test('every country appears in some nearest pool over the reachable sphere', () => {
  const POOL_SIZE = 10; // mirrors the snap pool size in spin-select.ts
  const EL_LIMIT = 75 * DEG; // the spin elevation clamp
  const STEP = 1.5 * DEG;
  const reached = new Set<string>();

  for (let el = -EL_LIMIT; el <= EL_LIMIT; el += STEP) {
    for (let az = -Math.PI; az < Math.PI; az += STEP) {
      for (const entry of rankNearest(el, az, POOL_SIZE)) {
        reached.add(entry.code);
      }
    }
  }

  const unreachable = COUNTRIES.filter((c) => !reached.has(c.code)).map((c) => c.code);
  expect(unreachable).toEqual([]);
});

test('pickStep moves every country to another one on the side it steps toward', () => {
  const wrong: string[] = [];

  for (const country of COUNTRIES) {
    for (const dir of [-1, 1] as const) {
      const { code } = pickStep(country.lat * DEG, country.lon * DEG, dir);
      const landed = COUNTRIES.find((c) => c.code === code)!;
      const turn = Math.atan2(
        Math.sin((landed.lon - country.lon) * DEG),
        Math.cos((landed.lon - country.lon) * DEG),
      );
      if (landed.code === country.code || Math.sign(turn) !== dir) {
        wrong.push(`${country.code} ${dir} -> ${landed.code}`);
      }
    }
  }

  expect(wrong).toEqual([]);
});

test('pickStep lands on the first country a drag along the same latitude would centre', () => {
  const FINE = 0.05 * DEG; // finer than the step's own sweep, so a skip shows
  const skipped: string[] = [];

  for (const country of COUNTRIES) {
    const el = country.lat * DEG;
    const az = country.lon * DEG;
    for (const dir of [-1, 1] as const) {
      let firstOther = country.code;
      for (let offset = FINE; firstOther === country.code; offset += FINE) {
        firstOther = rankNearest(el, az + dir * offset, 1)[0].code;
      }
      const stepped = pickStep(el, az, dir).code;
      if (stepped !== firstOther)
        skipped.push(`${country.code} ${dir}: ${stepped} not ${firstOther}`);
    }
  }

  expect(skipped).toEqual([]);
});

test('pickStep leaves its cursor inside the landed country on the side it stepped toward', () => {
  const wrong: string[] = [];

  for (const country of COUNTRIES) {
    const el = country.lat * DEG;
    const az = country.lon * DEG;
    for (const dir of [-1, 1] as const) {
      const step = pickStep(el, az, dir);
      const turn = Math.atan2(Math.sin(step.az - az), Math.cos(step.az - az));
      if (rankNearest(el, step.az, 1)[0].code !== step.code || Math.sign(turn) !== dir) {
        wrong.push(`${country.code} ${dir} -> ${step.code}`);
      }
    }
  }

  expect(wrong).toEqual([]);
});
