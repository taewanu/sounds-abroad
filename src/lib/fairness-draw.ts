import type { ChartFile } from './chart-schema';
import { activeCountries } from './countries';

const VISITED_WEIGHT = 0.08; // how strongly an already-seen country is avoided

// Weighted random draw from `pool`, biased away from already-visited countries
// so the same few do not repeat. `r` (in [0, 1)) is the injected draw position,
// so the bias stays testable without stubbing Math.random.
export function weightedDraw(
  pool: readonly string[],
  visited: ReadonlySet<string>,
  r: number,
): string {
  const weights = pool.map((code) => (visited.has(code) ? VISITED_WEIGHT : 1));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let position = r * total;
  for (let i = 0; i < pool.length; i++) {
    position -= weights[i];
    if (position <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// The visited set with `code` added. Returns the input set unchanged when the
// code is already present, so settling on the same country does not force a
// re-render through a functional setState.
export function addVisited(visited: ReadonlySet<string>, code: string): ReadonlySet<string> {
  if (visited.has(code)) return visited;
  const next = new Set(visited);
  next.add(code);
  return next;
}

// The countries a draw can land on and have something to show: those whose
// entry has tracks. A listed country has none until its first successful crawl.
export function codesWithTracks(countries: ChartFile['countries']): string[] {
  return Object.keys(countries).filter((code) => countries[code].tracks.length > 0);
}

export function pickShuffleCountry(
  visited: ReadonlySet<string>,
  exclude: readonly string[],
  drawable: readonly string[],
  rng: () => number = Math.random,
): string {
  const excluded = new Set(exclude);
  const allowed = activeCountries(drawable)
    .map((c) => c.code)
    .filter((code) => !excluded.has(code));
  const withTracks = new Set(drawable);
  const pool = allowed.filter((code) => withTracks.has(code));
  return weightedDraw(pool.length > 0 ? pool : allowed, visited, rng());
}
