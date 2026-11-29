import { expect, test } from 'vitest';

import { COUNTRIES } from '@/lib/countries';

import { namedCountryCode } from './country-name-label';

const [selected, hovered] = COUNTRIES.map((c) => c.code);

test('namedCountryCode names the hovered country over a different selected one', () => {
  expect(namedCountryCode(hovered, selected)).toBe(hovered);
});

test('namedCountryCode gives the name back to the selected country when nothing is hovered', () => {
  expect(namedCountryCode(null, selected)).toBe(selected);
});

test('namedCountryCode names nothing when nothing is hovered or selected', () => {
  expect(namedCountryCode(null, null)).toBeNull();
});
