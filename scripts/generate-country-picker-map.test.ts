// @vitest-environment node

import { readFileSync } from 'node:fs';

import { expect, test } from 'vitest';

import { COUNTRIES } from '../src/lib/countries';
import positions from '../src/lib/country-picker-positions.json';
import { generateCountryPickerMap } from './generate-country-picker-map';

test('the published drawer map matches the generator', () => {
  const asset = readFileSync(
    new URL('../public/data/country-picker-world.svg', import.meta.url),
    'utf8',
  );
  const generated = generateCountryPickerMap();
  expect(asset === generated.svg).toBe(true);
  expect(positions).toEqual(generated.positions);
});

test('every catalogue market has a shape in its own region, even without an atlas polygon', () => {
  const { svg } = generateCountryPickerMap();
  for (const { code, region } of COUNTRIES) {
    const group = svg.split(`<g id="${region}">\n`)[1].split('\n</g>')[0];
    expect(group).toContain(`<g id="${code}">`);
  }
});
