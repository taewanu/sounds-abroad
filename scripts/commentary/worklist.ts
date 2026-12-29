import { EAGER_TRACK_COUNT, type ChartFile, type Country } from '../../src/lib/chart-schema';
import { DEFAULT_LANG, commentaryKey, type CommentaryStore } from '../../src/lib/commentary-store';
import { COUNTRIES, type Region } from '../../src/lib/countries';
import { countryGem } from '../../src/lib/select-gem';
import { isActiveCard } from './active-card';
import {
  DEFAULT_MAX_ATTEMPTS,
  NO_STATED_CAUSE_WAIT_MS,
  SOURCE_LIMIT_WAIT_MS,
  type DropsStore,
} from './drops';

/**
 * The worklist for a drafting pass: which charting tracks still need a card. A
 * track qualifies if it holds a country's top N, its movement is significant,
 * or it is some country's gem (ADR-0014), AND it has no bakeable card, so a
 * pass surfaces a deduped list of the rows people see first instead of every
 * charting track (ADR-0026).
 */

export type WorklistReason =
  | 'new-entry'
  | 'rank-jump'
  | 'top-debut'
  | 'local-gem'
  | 'top-chart'
  | 'no-cause-retry';

export interface WorklistItem {
  key: string;
  artist: string;
  name: string;
  bestRank: number;
  reason: WorklistReason;
  confidence: ConfidenceLevel;
  /** Some country's selected gem (ADR-0014): sorts as if confident. */
  isGem: boolean;
  countries: { cc: string; rank: number }[];
}

export interface WorklistOptions {
  lang?: string;
  /** A climb of at least this many ranks counts as significant. */
  jumpBy?: number;
  /**
   * The upper chart: every track holding this rank or better queues, and
   * entering it counts as significant.
   */
  topN?: number;
  /**
   * Re-attempts a gate-dropped track gets before it falls off the list. Defaults
   * to DEFAULT_MAX_ATTEMPTS so a track that keeps dropping stops re-spending a
   * drafter call every batch.
   */
  maxAttempts?: number;
}

const DEFAULT_JUMP_BY = 10;
const DEFAULT_TOP_N = 10;

interface Aggregate {
  artist: string;
  name: string;
  bestRank: number;
  countries: { cc: string; rank: number }[];
}

/** The songs-chart rows a payload holds for a country: its eager rows, and its gem when that lies past them. */
function payloadRows(country: Country): Country['tracks'] {
  return country.localGem ? [...country.tracks, country.localGem] : country.tracks;
}

function aggregateByKey(chart: ChartFile, lang: string): Map<string, Aggregate> {
  const byKey = new Map<string, Aggregate>();
  for (const [cc, country] of Object.entries(chart.countries)) {
    if (!country.valid) continue;
    for (const track of payloadRows(country)) {
      const key = commentaryKey(lang, track.artist, track.name);
      const existing = byKey.get(key);
      if (existing) {
        existing.countries.push({ cc, rank: track.rank });
        existing.bestRank = Math.min(existing.bestRank, track.rank);
      } else {
        byKey.set(key, {
          artist: track.artist,
          name: track.name,
          bestRank: track.rank,
          countries: [{ cc, rank: track.rank }],
        });
      }
    }
  }
  return byKey;
}

/**
 * How broad a track's chart footprint is, orthogonal to how far it moved. It
 * breaks ties because a card shows in every country that charts its track.
 * It keeps no track off the queue, since a song
 * popular in one country is the app's premise, and a position with no stated
 * cause already gets no card (ADR-0026).
 *
 * Confidence is "ok" only on genuine breadth, since we hold no artist-home-market
 * data and, by default, no day-over-day volatility. Two signals stand in for it:
 *   1. cross-region reach: charting in 2+ distinct regions (a hit spilling past
 *      its home region), or
 *   2. a broad same-region footprint: 3+ distinct countries even within one
 *      region (sustained regional reach, not a one-off storefront).
 * Anything thinner is "low": a lone storefront, or two storefronts that share a
 * region (adjacent markets alone don't separate a real regional hit from a
 * thin-market quirk). Adjacency is necessary but not sufficient; breadth is.
 */
export type ConfidenceLevel = 'low' | 'ok';

const BROAD_FOOTPRINT_MIN = 3;

const REGION_BY_CC = new Map<string, Region>(COUNTRIES.map((c) => [c.code, c.region]));

export function chartConfidence(countries: readonly { cc: string }[]): ConfidenceLevel {
  const distinctCountries = new Set(countries.map((c) => c.cc));
  const distinctRegions = new Set<Region>();
  for (const cc of distinctCountries) {
    const region = REGION_BY_CC.get(cc);
    if (region) distinctRegions.add(region);
  }

  // Spilled past one region: a hit, not a single-market quirk.
  if (distinctRegions.size > 1) return 'ok';

  // Broad reach within a single region still reads as a real story.
  if (distinctCountries.size >= BROAD_FOOTPRINT_MIN) return 'ok';

  // A lone storefront, or a same-region pair: too thin to trust.
  return 'low';
}

/**
 * The set of commentary keys currently selected as some country's gem with
 * real evidence behind the pick (ADR-0014): "entirely their own" or "a local
 * favorite", meaning an actual low-spread track exists. Excludes the
 * "their most local pick today" fallback tier deliberately: that tier fires
 * precisely when a market has no genuinely local track, so it carries the
 * same thin evidence chartConfidence already distrusts, not a reason to
 * bypass it.
 */
function gemKeys(chart: ChartFile, lang: string): Set<string> {
  const keys = new Set<string>();
  for (const country of Object.values(chart.countries)) {
    if (!country.valid) continue;
    const selection = countryGem(country);
    if (!selection || selection.tier === 'their most local pick today') continue;
    keys.add(commentaryKey(lang, selection.gem.artist, selection.gem.name));
  }
  return keys;
}

function bestRankByKey(chart: ChartFile | null, lang: string): Map<string, number> {
  const best = new Map<string, number>();
  if (!chart) return best;
  for (const country of Object.values(chart.countries)) {
    if (!country.valid) continue;
    for (const track of country.tracks) {
      const key = commentaryKey(lang, track.artist, track.name);
      const prev = best.get(key);
      if (prev === undefined || track.rank < prev) best.set(key, track.rank);
    }
  }
  return best;
}

function classify(
  cur: number,
  prev: number | undefined,
  hasHistory: boolean,
  jumpBy: number,
  topN: number,
): WorklistReason | null {
  // With no prior snapshot nothing has measurably moved; the top-N rule still
  // queues the upper chart.
  if (!hasHistory) return null;
  if (prev === undefined) return 'new-entry';
  if (prev - cur >= jumpBy) return 'rank-jump';
  if (cur <= topN && prev > topN) return 'top-debut';
  return null;
}

function upperCharts(item: Aggregate, topN: number) {
  return new Set(item.countries.filter(({ rank }) => rank <= topN).map(({ cc }) => cc));
}

function credit(coverage: Map<string, number>, charts: Set<string>) {
  for (const cc of charts) coverage.set(cc, (coverage.get(cc) ?? 0) + 1);
}

function prioritizeUpperCharts(items: WorklistItem[], coverage: Map<string, number>, topN: number) {
  const pending: { item: WorklistItem; charts: Set<string> }[] = [];
  const deeper: WorklistItem[] = [];
  for (const item of items) {
    if (item.bestRank <= topN) pending.push({ item, charts: upperCharts(item, topN) });
    else deeper.push(item);
  }

  const ordered: WorklistItem[] = [];
  while (pending.length) {
    let best = 0;
    let lowest = Infinity;
    let reach = 0;
    for (let i = 0; i < pending.length; i++) {
      let min = Infinity;
      let gain = 0;
      for (const cc of pending[i].charts) {
        const count = coverage.get(cc) ?? 0;
        if (count < min) {
          min = count;
          gain = 1;
        } else if (count === min) gain++;
      }
      if (min < lowest || (min === lowest && gain > reach)) {
        best = i;
        lowest = min;
        reach = gain;
      }
    }
    const [pick] = pending.splice(best, 1);
    ordered.push(pick.item);
    credit(coverage, pick.charts);
  }
  return ordered.concat(deeper);
}

export function computeWorklist(input: {
  current: ChartFile;
  previous: ChartFile | null;
  commentary: CommentaryStore;
  drops?: DropsStore;
  now?: Date;
  options?: WorklistOptions;
  include?: (item: WorklistItem) => boolean;
}): WorklistItem[] {
  const lang = input.options?.lang ?? DEFAULT_LANG;
  const jumpBy = input.options?.jumpBy ?? DEFAULT_JUMP_BY;
  const topN = input.options?.topN ?? DEFAULT_TOP_N;
  const maxAttempts = input.options?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const drops = input.drops ?? {};
  const nowDate = input.now ?? new Date();
  const now = nowDate.getTime();

  const current = aggregateByKey(input.current, lang);
  const previousBest = bestRankByKey(input.previous, lang);
  const hasHistory = input.previous !== null;
  const gems = gemKeys(input.current, lang);

  const coverage = new Map<string, number>();
  const items: WorklistItem[] = [];
  for (const [key, agg] of current) {
    const card = input.commentary[key];
    if (card && isActiveCard(key, card, nowDate)) {
      credit(coverage, upperCharts(agg, topN));
      continue;
    }
    if ((drops[key]?.attempts ?? 0) >= maxAttempts) continue; // tombstoned: retries spent
    const sourceLimitedAt = Date.parse(drops[key]?.sourceLimitedAt ?? '');
    if (now - sourceLimitedAt < SOURCE_LIMIT_WAIT_MS) continue;
    const noStatedCauseAt = Date.parse(drops[key]?.noStatedCauseAt ?? '');
    if (now - noStatedCauseAt < NO_STATED_CAUSE_WAIT_MS) continue; // no stated cause yet: wait
    const isGem = gems.has(key);
    // Snapshots rank only the eager rows, so a track charting nowhere above
    // them has no earlier rank to have moved from.
    const movementReason =
      agg.bestRank <= EAGER_TRACK_COUNT
        ? classify(agg.bestRank, previousBest.get(key), hasHistory, jumpBy, topN)
        : null;
    // A gem and a top-N track queue with no rank movement, since a stable hit
    // never moves (ADR-0026). A top-N track whose no-stated-cause wait has ended
    // is labelled a retry. A movement reason still wins, as the more specific story.
    const topChartReason = Number.isNaN(noStatedCauseAt) ? 'top-chart' : 'no-cause-retry';
    const reason =
      movementReason ??
      (isGem ? 'local-gem' : null) ??
      (agg.bestRank <= topN ? topChartReason : null);
    if (!reason) continue;
    items.push({
      key,
      artist: agg.artist,
      name: agg.name,
      bestRank: agg.bestRank,
      reason,
      confidence: chartConfidence(agg.countries),
      isGem,
      countries: [...agg.countries].sort((a, b) => a.rank - b.rank),
    });
  }

  // Preserve breadth, gem status, rank and key as tie-breakers for equal coverage.
  const confidenceWeight = (item: WorklistItem) =>
    item.confidence === 'low' && !item.isGem ? 1 : 0;
  items.sort(
    (a, b) =>
      confidenceWeight(a) - confidenceWeight(b) ||
      a.bestRank - b.bestRank ||
      a.key.localeCompare(b.key),
  );
  const candidates = input.include ? items.filter(input.include) : items;
  return prioritizeUpperCharts(candidates, coverage, topN);
}
