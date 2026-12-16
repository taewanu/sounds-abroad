// @vitest-environment node

import { readFileSync } from 'node:fs';

import { expect, test } from 'vitest';

import { generateCountryPickerMap } from './generate-country-picker-map';

test('the published drawer map matches the generator', () => {
  const asset = readFileSync(
    new URL('../public/data/country-picker-world.svg', import.meta.url),
    'utf8',
  );
  expect(asset === generateCountryPickerMap()).toBe(true);
});
