import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { GeometryCollection, Topology } from 'topojson-specification';

import { indexCountryRings } from '@/lib/country-at-point';
import { buildCountryOutlines } from '@/lib/country-outlines';

export const { byIsoRings } = buildCountryOutlines(
  JSON.parse(
    readFileSync(join(process.cwd(), 'public/data/countries-50m.json'), 'utf-8'),
  ) as Topology<{ countries: GeometryCollection }>,
);
export const index = indexCountryRings(byIsoRings);
