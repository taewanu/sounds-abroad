import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { GeometryCollection, Topology } from 'topojson-specification';
import { expect, test } from 'vitest';

import { activeCountries, COUNTRIES } from './countries';
import { countryAt, indexCountryRings } from './country-at-point';
import { countryLabelPoint } from './country-label-point';
import { buildCountryOutlines } from './country-outlines';
import { EXPANSION_COUNTRIES } from './expansion-countries';

const topology = JSON.parse(
  readFileSync(join(process.cwd(), 'public/data/countries-50m.json'), 'utf-8'),
) as Topology<{ countries: GeometryCollection }>;
const { byIsoRings } = buildCountryOutlines(topology);
const index = indexCountryRings(byIsoRings);

test('indexCountryRings indexes every charted country', () => {
  expect(index.map((c) => c.code)).toEqual(COUNTRIES.map((c) => c.code));
});

test('country emphasis has geometry even when a country is outside the gesture pool', () => {
  const [inactive] = EXPANSION_COUNTRIES;
  const countries = activeCountries([]);
  const outlines = buildCountryOutlines(topology, 1, countries);
  const rings = outlines.emphasisRingsByIso.get(inactive.isoNum)!;

  expect(rings.length).toBeGreaterThan(0);
  expect(outlines.byIsoRings.has(inactive.isoNum)).toBe(false);
  expect(outlines.byIso.has(inactive.isoNum)).toBe(false);
  expect(
    countryAt(indexCountryRings(outlines.byIsoRings), countryLabelPoint(rings, inactive)),
  ).toBeNull();
  for (const country of countries) {
    expect(outlines.emphasisRingsByIso.get(country.isoNum)).toBe(
      outlines.byIsoRings.get(country.isoNum),
    );
  }
});

test.each(COUNTRIES.map((c) => [c.code, c] as const))(
  'countryAt picks the country at its own label point (%s)',
  (_, country) => {
    const point = countryLabelPoint(byIsoRings.get(country.isoNum)!, country);

    expect(countryAt(index, point)).toBe(country.code);
  },
);

test.each([
  { lat: 0, lon: -140 },
  { lat: -30, lon: -15 },
  { lat: -30, lon: 80 },
  { lat: -89, lon: 0 },
])('countryAt picks nothing over open ocean or uncharted land (%o)', (point) => {
  expect(countryAt(index, point)).toBeNull();
});

// A square ring in raw [-180, 180] longitudes that spans the antimeridian, as topology stores it.
const ANTIMERIDIAN_SQUARE: [number, number][] = [
  [170, -10],
  [-170, -10],
  [-170, 10],
  [170, 10],
  [170, -10],
];
const HOLE: [number, number][] = [
  [175, -5],
  [175, 5],
  [-175, 5],
  [-175, -5],
  [175, -5],
];

test.each([179, -179, 180, -180, 171, -171])(
  'countryAt picks a ring that spans the antimeridian at longitude %d',
  (lon) => {
    const [country] = COUNTRIES;
    const spanning = indexCountryRings(new Map([[country.isoNum, [ANTIMERIDIAN_SQUARE]]]));

    expect(countryAt(spanning, { lat: 0, lon })).toBe(country.code);
  },
);

test.each([0, 165, -165])(
  'countryAt picks nothing outside a ring that spans the antimeridian at longitude %d',
  (lon) => {
    const [country] = COUNTRIES;
    const spanning = indexCountryRings(new Map([[country.isoNum, [ANTIMERIDIAN_SQUARE]]]));

    expect(countryAt(spanning, { lat: 0, lon })).toBeNull();
  },
);

test('countryAt picks nothing inside a hole and the country between hole and outline', () => {
  const [country] = COUNTRIES;
  const holed = indexCountryRings(new Map([[country.isoNum, [ANTIMERIDIAN_SQUARE, HOLE]]]));

  expect(countryAt(holed, { lat: 0, lon: 180 })).toBeNull();
  expect(countryAt(holed, { lat: 8, lon: 180 })).toBe(country.code);
});
