import type { Country, Track } from './chart-schema';

export type GemTier = 'entirely their own' | 'a local favorite' | 'their most local pick today';

export interface GemSelection {
  gem: Track;
  tier: GemTier;
}

// Strongest to weakest, matching gemTier's own order below. The single source
// other modules (e.g. the gem card's strength meter) read from, so they can't
// drift out of sync with a tier being added or reordered here.
export const GEM_TIER_STRENGTH: Record<GemTier, number> = {
  'entirely their own': 3,
  'a local favorite': 2,
  'their most local pick today': 1,
};

/**
 * Picks a Local Gem from a songs chart's baked spread counts (ADR-0013): the
 * best-ranked spread-1 track; failing that, a top track with spread 2-3;
 * otherwise the lowest-spread, best-ranked track, so a homogenized market
 * still returns a gem. Handed the whole chart, since an exclusive track can
 * sit anywhere in it, the eager rows included (ADR-0027).
 *
 * Returns null for an empty track list: a failed crawl with no
 * carried-forward snapshot can leave a country with none (crawlCountry writes
 * `emptyCountry`), and that's the caller's "nothing to show" case to render,
 * not this function's to guess at.
 */
export function selectGem(tracks: Track[]): GemSelection | null {
  if (tracks.length === 0) return null;

  const topTrack = bestRanked(tracks);
  const uniqueTracks = tracks.filter((track) => track.spread === 1);

  let gem: Track;
  if (uniqueTracks.length > 0) gem = bestRanked(uniqueTracks);
  else if (topTrack.spread === 2 || topTrack.spread === 3) gem = topTrack;
  else gem = lowestSpread(tracks);

  return { gem, tier: gemTier(gem) };
}

/**
 * How strongly a gem is the country's own, read from the gem alone so a gem the
 * crawl chose needs no chart beside it: a spread-1 top track is "entirely their
 * own"; a spread-1 track further down, or a top track with spread 2-3, is "a
 * local favorite"; anything else is "their most local pick today". Rank 1 is
 * the top, which every crawled chart starts at.
 */
export function gemTier(gem: Track): GemTier {
  if (gem.spread === 1) return gem.rank === 1 ? 'entirely their own' : 'a local favorite';
  if (gem.rank === 1 && (gem.spread === 2 || gem.spread === 3)) return 'a local favorite';
  return 'their most local pick today';
}

/**
 * The gem a country shows and a shuffle plays, the one way every reader asks.
 * The crawl's pick where the payload carries one; otherwise, for a blob written
 * before the crawl picked, the pick from the rows that travelled.
 */
export function countryGem(country: Country): GemSelection | null {
  const gem = country.gem ?? selectGem(country.tracks)?.gem;
  return gem ? { gem, tier: gemTier(gem) } : null;
}

function bestRanked(tracks: Track[]): Track {
  return tracks.reduce((best, track) => (track.rank < best.rank ? track : best));
}

function lowestSpread(tracks: Track[]): Track {
  return tracks.reduce((lowest, track) => {
    const trackSpread = track.spread ?? Infinity;
    const lowestSpread = lowest.spread ?? Infinity;
    if (trackSpread !== lowestSpread) return trackSpread < lowestSpread ? track : lowest;
    return track.rank < lowest.rank ? track : lowest;
  });
}
