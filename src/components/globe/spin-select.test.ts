import { type Camera, PerspectiveCamera, Vector2, Vector3 } from 'three';
import { expect, test } from 'vitest';

import { COUNTRIES } from '@/lib/countries';
import { countryLabelPoint } from '@/lib/country-label-point';
import { latLonToVec3 } from '@/lib/lat-lon-to-vec3';

import { byIsoRings, index } from './country-index.fixture';
import { LENS_DRAG_MAGNIFY, LENS_RADIUS, lensPoint } from './country-lens';
import { facesCamera, namedEntry, labelPosition, pickVisibleCountry } from './country-name-pick';
import { pickHoverCountry, pickSnapCountry, pickStep, rankNearest } from './spin-select';

const GLOBE_RADIUS = 3.5;
const DEG = Math.PI / 180;
// Past this angle from the camera direction, the unit globe's surface faces away from the camera.
const HORIZON = Math.acos(1 / GLOBE_RADIUS);
const SIZE = 600;
const OFF_LIMB_PX = 6;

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

test('visible outlying land stays selectable when its main label is beyond the horizon', () => {
  const camera = cameraFacing(directionOf('jp'));
  const outlyingLand = latLonToVec3(61, -158);
  const country = namedEntry('us', byIsoRings)!;
  expect(facesCamera(outlyingLand, camera.position)).toBe(true);
  expect(facesCamera(country.anchor, camera.position)).toBe(false);
  const point = outlyingLand.project(camera);
  const cursor = { x: ((point.x + 1) * SIZE) / 2, y: ((1 - point.y) * SIZE) / 2 };
  const size = { width: SIZE, height: SIZE };
  const bounds = { left: 0, top: 0, right: SIZE, bottom: SIZE };
  const pick = (x: number, y: number) => pickVisibleCountry(camera, size, index, 1, bounds, x, y);
  expect(pick(cursor.x, cursor.y)).toBe(country.country.code);
  expect(pick(0, 0)).toBeNull();
  expect(pick(SIZE / 2, SIZE / 2)).toBe('jp');
  expect(
    labelPosition(country.anchor, camera, size, 1, bounds, cursor, {
      offsetWidth: 90,
      offsetHeight: 16,
    }),
  ).toEqual([cursor.x, cursor.y - 20]);
  expect(
    pickVisibleCountry(
      camera,
      size,
      index,
      1,
      { ...bounds, bottom: cursor.y - 1 },
      cursor.x,
      cursor.y,
    ),
  ).toBeNull();
});

test('a drag names outlying land at the centre when the main label is beyond the horizon', () => {
  const camera = cameraFacing(latLonToVec3(-21.12, 55.5));
  const code = pickHoverCountry(camera, SIZE, SIZE, SIZE / 2, SIZE / 2, index);
  const { anchor } = namedEntry(code, byIsoRings)!;
  expect(facesCamera(anchor, camera.position)).toBe(false);
  const size = { width: SIZE, height: SIZE };
  const bounds = { left: 0, top: 0, right: SIZE, bottom: SIZE };
  expect(
    labelPosition(anchor, camera, size, 1, bounds, 'centre', { offsetWidth: 90, offsetHeight: 16 }),
  ).toEqual([SIZE / 2, SIZE / 2]);
});

test.each(COUNTRIES.map((c) => [c.code, c] as const))(
  'pickHoverCountry names the country whose label point is under the cursor (%s)',
  (_, country) => {
    const point = countryLabelPoint(byIsoRings.get(country.isoNum)!, country);
    const camera = cameraFacing(latLonToVec3(point.lat, point.lon));

    expect(pickHoverCountry(camera, SIZE, SIZE, SIZE / 2, SIZE / 2, index)).toBe(country.code);
  },
);

test.each(COUNTRIES.map((c) => [c.code, c] as const))(
  'pickHoverCountry names the country whose magnified land is under the cursor (%s)',
  (_, country) => {
    const point = countryLabelPoint(byIsoRings.get(country.isoNum)!, country);
    const label = latLonToVec3(point.lat, point.lon);
    // Aim the lens a third of its radius off the label point, where the lens moves land most.
    const tilt = new Vector3().crossVectors(label, new Vector3(0, 1, 0)).normalize();
    const camera = cameraFacing(label.clone().applyAxisAngle(tilt, LENS_RADIUS / 3));
    const axis = camera.position.clone().normalize();
    const drawn = lensPoint(new Vector3(), label, axis, LENS_DRAG_MAGNIFY).project(camera);

    expect(
      pickHoverCountry(
        camera,
        SIZE,
        SIZE,
        ((drawn.x + 1) / 2) * SIZE,
        ((1 - drawn.y) / 2) * SIZE,
        index,
        LENS_DRAG_MAGNIFY,
      ),
    ).toBe(country.code);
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

test('every country is the nearest one when the globe rests over it', () => {
  const EL_LIMIT = 75 * DEG; // the spin elevation clamp

  const unreachable = COUNTRIES.filter(
    (c) =>
      Math.abs(c.lat * DEG) > EL_LIMIT ||
      rankNearest(c.lat * DEG, c.lon * DEG, 1)[0].code !== c.code,
  ).map((c) => c.code);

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
