import { describe, expect, test } from 'vitest';

import { EAGER_TRACK_COUNT, type Country, type Track } from './chart-schema';
import { countryGem, selectGem } from './select-gem';

function makeTrack(rank: number, spread?: number): Track {
  return {
    rank,
    name: `Track ${rank}`,
    artist: `Artist ${rank}`,
    previewUrl: null,
    artworkUrl: 'https://example.com/art.jpg',
    appleUrl: 'https://music.apple.com/x',
    spotifyUrl: 'https://open.spotify.com/search/x',
    spread,
  };
}

describe('selectGem', () => {
  test('the rank-1 track with spread 1 is entirely their own', () => {
    const gem = makeTrack(1, 1);
    const tracks = [gem, makeTrack(2, 5), makeTrack(3, 12)];

    expect(selectGem(tracks)).toEqual({ gem, tier: 'entirely their own' });
  });

  test("a spread-1 track that isn't rank 1 is a local favorite", () => {
    const topTrack = makeTrack(1, 8);
    const gem = makeTrack(3, 1);
    const tracks = [topTrack, makeTrack(2, 6), gem];

    expect(selectGem(tracks)).toEqual({ gem, tier: 'a local favorite' });
  });

  test('a top-ranked track with spread 2 or 3 is a local favorite', () => {
    const gem = makeTrack(1, 3);
    const tracks = [gem, makeTrack(2, 8), makeTrack(3, 15)];

    expect(selectGem(tracks)).toEqual({ gem, tier: 'a local favorite' });
  });

  test('a homogenized market with no low-spread track falls back to the lowest-spread, best-ranked track', () => {
    const gem = makeTrack(2, 20);
    const tracks = [makeTrack(1, 25), gem, makeTrack(3, 20)];

    expect(selectGem(tracks)).toEqual({
      gem,
      tier: 'their most local pick today',
    });
  });

  test('in a homogenized market, picks the exact lowest-spread track even among close values', () => {
    const gem = makeTrack(2, 38);
    const tracks = [makeTrack(1, 40), gem, makeTrack(3, 40)];

    expect(selectGem(tracks)).toEqual({
      gem,
      tier: 'their most local pick today',
    });
  });

  test('treats a missing spread as lower priority than any known spread in the fallback tie-break', () => {
    const gem = makeTrack(2, 20);
    const tracks = [makeTrack(1, undefined), gem, makeTrack(3, undefined)];

    expect(selectGem(tracks)).toEqual({
      gem,
      tier: 'their most local pick today',
    });
  });

  test('returns null for an empty track list', () => {
    expect(selectGem([])).toBeNull();
  });
});

describe('countryGem', () => {
  function makeCountry(tracks: Track[], gem?: Track): Country {
    return { name: 'Chart under test', valid: true, tracks, localGem: gem };
  }

  test("the crawl's gem stands over any pick from the rows that travelled", () => {
    const tracks = [makeTrack(1, 9), makeTrack(2, 4)];
    const gem = makeTrack(40, 1);

    expect(countryGem(makeCountry(tracks, gem))).toEqual({ gem, tier: 'a local favorite' });
  });

  test('a gem the crawl carries reads the tier its own spread and rank earn', () => {
    const gem = makeTrack(1, 1);

    expect(countryGem(makeCountry([gem], gem))?.tier).toBe('entirely their own');
  });

  test('a payload written before the crawl chose a gem falls back to the rows that travelled', () => {
    const tracks = [makeTrack(1, 9), makeTrack(2, 1)];

    expect(countryGem(makeCountry(tracks))).toEqual(selectGem(tracks));
  });

  test('a country with no rows and no gem has none', () => {
    expect(countryGem(makeCountry([]))).toBeNull();
  });
});

describe('countryGem over a payload split the way the crawl splits it', () => {
  // A fixed-seed generator, so a failing chart can be replayed.
  function generator(seed: number) {
    let state = seed;
    return (below: number) => {
      state = (state * 1103515245 + 12345) % 2 ** 31;
      return state % below;
    };
  }

  function splitPayload(chart: Track[]): Country {
    const whole = selectGem(chart)?.gem;
    return {
      name: 'Chart under test',
      valid: true,
      tracks: chart.slice(0, EAGER_TRACK_COUNT),
      localGem: whole && whole.rank > EAGER_TRACK_COUNT ? whole : undefined,
    };
  }

  test('always reads the gem a pick over the whole chart makes', () => {
    const next = generator(373);
    for (let run = 0; run < 2000; run++) {
      const length = 1 + next(100);
      // Spreads run wider in the eager rows, as widely charted hits sit there, so
      // charts whose only spread-1 tracks lie deeper come up often; the ranges
      // stay small enough for ties and every tier.
      const chart = Array.from({ length }, (_, i) => {
        const widest = i < EAGER_TRACK_COUNT ? 40 : 6;
        return makeTrack(i + 1, next(10) === 0 ? undefined : 1 + next(widest));
      });

      expect(countryGem(splitPayload(chart))).toEqual(selectGem(chart));
    }
  });
});
