'use client';

import type { GeometryCollection, Topology } from 'topojson-specification';

const TOPOLOGY_URL = '/data/countries-50m.json';

export type CountryTopology = Topology<{ countries: GeometryCollection }>;

async function loadCountryTopology(): Promise<CountryTopology> {
  const res = await fetch(TOPOLOGY_URL);
  if (!res.ok) {
    throw new Error(`topo-loader: fetch ${TOPOLOGY_URL} failed (${res.status})`);
  }
  return (await res.json()) as CountryTopology;
}

let topologyPromise: Promise<CountryTopology | null> | null = null;

export function getCountryTopologyPromise(): Promise<CountryTopology | null> {
  topologyPromise ??= loadCountryTopology().catch((err: unknown) => {
    console.error('Failed to load country topology', err);
    topologyPromise = null;
    return null;
  });
  return topologyPromise;
}
