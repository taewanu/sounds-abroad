import { expect, test, vi } from 'vitest';

import {
  EAGER_TRACK_COUNT,
  type ChartFile,
  type Country,
  type Track,
} from '../../src/lib/chart-schema';
import type { Commentary } from '../../src/lib/chart-schema';
import {
  COMMENTARY_EXPIRY_MS,
  commentaryKey,
  type CommentaryStore,
} from '../../src/lib/commentary-store';
import { bakeCommentary } from '../crawl/run';
import { NO_STATED_CAUSE_WAIT_MS, type DropsStore } from './drops';
import { chartConfidence, computeWorklist } from './worklist';

vi.mock('./withdrawn.json', () => ({
  default: { 'en:artist|song': ['2026-05-16T11:00:00.000Z'] },
}));

function track(rank: number, artist: string, name: string, spread?: number): Track {
  return {
    rank,
    name,
    artist,
    previewUrl: null,
    artworkUrl: 'https://art/x/600x600bb.jpg',
    appleUrl: 'https://music.apple.com/x/1',
    spotifyUrl: 'https://open.spotify.com/search/x',
    spread,
  };
}

function country(name: string, tracks: Track[]): Country {
  return { name, valid: true, tracks };
}

function chart(countries: ChartFile['countries']): ChartFile {
  return { lastUpdated: '2026-05-16T00:00:00.000Z', countries };
}

const NOW = new Date('2026-05-16T12:00:00.000Z');

function card(overrides: Partial<Commentary> = {}): Commentary {
  return {
    lead: 'Already written.',
    tag: 'new entry',
    claim: 'why-charting',
    sources: ['https://example.com/a'],
    generatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function storeWith(...keys: string[]): CommentaryStore {
  return Object.fromEntries(keys.map((key) => [key, card()]));
}

function agedBy(ms: number): string {
  return new Date(NOW.getTime() - ms).toISOString();
}

test('dedups a track that charts in several countries into one item', () => {
  const current = chart({
    kr: country('South Korea', [track(5, 'Artist A', 'Song A')]),
    us: country('United States', [track(3, 'Artist A', 'Song A')]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items).toHaveLength(1);
  expect(items[0].bestRank).toBe(3);
  expect(items[0].countries).toEqual([
    { cc: 'us', rank: 3 },
    { cc: 'kr', rank: 5 },
  ]);
});

test('excludes a track whose why-charting card is within its expiry', () => {
  const current = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A')]),
  });
  const commentary = {
    [commentaryKey('en', 'Artist A', 'Song A')]: card({
      generatedAt: agedBy(COMMENTARY_EXPIRY_MS - 1),
    }),
  };

  const items = computeWorklist({ current, previous: null, commentary, now: NOW });

  expect(items).toEqual([]);
});

test('queues a top-N track whose why-charting card has reached its expiry', () => {
  const current = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A')]),
  });
  const commentary = {
    [commentaryKey('en', 'Artist A', 'Song A')]: card({
      generatedAt: agedBy(COMMENTARY_EXPIRY_MS),
    }),
  };

  const items = computeWorklist({ current, previous: current, commentary, now: NOW });

  expect(items.map((i) => [i.name, i.reason])).toEqual([['Song A', 'top-chart']]);
});

test('queues a top-N track holding a fresh what-it-is card', () => {
  const current = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A')]),
  });
  const commentary = {
    [commentaryKey('en', 'Artist A', 'Song A')]: card({ claim: 'what-it-is' }),
  };

  const items = computeWorklist({ current, previous: current, commentary, now: NOW });

  expect(items.map((i) => [i.name, i.reason])).toEqual([['Song A', 'top-chart']]);
});

test('queues a stable single-country track at the top-N line, and nothing below it', () => {
  const tracks = [track(10, 'Artist A', 'Held'), track(11, 'Artist B', 'Below')];
  const current = chart({ jp: country('Japan', tracks) });
  const previous = chart({ jp: country('Japan', tracks) });

  const items = computeWorklist({ current, previous, commentary: {} });

  expect(items.map((i) => [i.name, i.reason, i.confidence])).toEqual([
    ['Held', 'top-chart', 'low'],
  ]);
});

test('excludes a top-N track that has spent its drop attempts (tombstoned)', () => {
  const current = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A')]),
  });
  const drops: DropsStore = {
    [commentaryKey('en', 'Artist A', 'Song A')]: {
      attempts: 2,
      reasons: ['tier-consistency'],
      lastTriedAt: '2026-06-23T00:00:00.000Z',
    },
  };

  const items = computeWorklist({
    current,
    previous: null,
    commentary: {},
    drops,
  });

  expect(items).toEqual([]);
});

test('still includes a track dropped fewer times than the budget', () => {
  const current = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A')]),
  });
  const drops: DropsStore = {
    [commentaryKey('en', 'Artist A', 'Song A')]: {
      attempts: 1,
      reasons: ['grounding: thin'],
      lastTriedAt: '2026-06-23T00:00:00.000Z',
    },
  };

  const items = computeWorklist({
    current,
    previous: null,
    commentary: {},
    drops,
  });

  expect(items).toHaveLength(1);
});

test('honors a custom maxAttempts budget', () => {
  const current = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A')]),
  });
  const drops: DropsStore = {
    [commentaryKey('en', 'Artist A', 'Song A')]: {
      attempts: 1,
      reasons: ['no-lyric'],
      lastTriedAt: '2026-06-23T00:00:00.000Z',
    },
  };

  const items = computeWorklist({
    current,
    previous: null,
    commentary: {},
    drops,
    options: { maxAttempts: 1 },
  });

  expect(items).toEqual([]);
});

test('includes a significant track with no commentary yet (cache miss)', () => {
  const current = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A')]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items.map((i) => i.name)).toEqual(['Song A']);
});

test('without history, queues only the top N', () => {
  const current = chart({
    us: country('United States', [
      track(2, 'Artist A', 'Top Song'),
      track(18, 'Artist B', 'Deep Cut'),
    ]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items.map((i) => [i.name, i.reason])).toEqual([['Top Song', 'top-chart']]);
});

test('flags a track absent from the previous snapshot as a new entry', () => {
  const previous = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A')]),
  });
  const current = chart({
    us: country('United States', [track(1, 'Artist A', 'Song A'), track(2, 'Artist B', 'Song B')]),
  });
  const commentary = storeWith(commentaryKey('en', 'Artist A', 'Song A'));

  const items = computeWorklist({ current, previous, commentary, now: NOW });

  expect(items.map((i) => i.name)).toEqual(['Song B']);
  expect(items[0].reason).toBe('new-entry');
});

test('flags a large climb as a rank jump', () => {
  const previous = chart({
    us: country('United States', [track(20, 'Artist A', 'Climber')]),
  });
  const current = chart({
    us: country('United States', [track(5, 'Artist A', 'Climber')]),
  });

  const items = computeWorklist({ current, previous, commentary: {} });

  expect(items).toHaveLength(1);
  expect(items[0].reason).toBe('rank-jump');
});

test.each([
  { currentRank: EAGER_TRACK_COUNT, expectedReason: 'local-gem' },
  { currentRank: EAGER_TRACK_COUNT - 9, expectedReason: 'rank-jump' },
])(
  'uses a prior deep Local Gem rank when it enters the eager rows ($expectedReason)',
  ({ currentRank, expectedReason }) => {
    const previousGem = track(EAGER_TRACK_COUNT + 1, 'Artist A', 'Climber', 1);
    const eager = [track(11, 'Artist B', 'Stable', 40)];
    const previous = chart({ us: { ...country('United States', eager), localGem: previousGem } });
    const current = chart({
      us: country('United States', [...eager, { ...previousGem, rank: currentRank }]),
    });

    const items = computeWorklist({ current, previous, commentary: {} });

    expect(items.map((i) => [i.name, i.reason])).toEqual([['Climber', expectedReason]]);
  },
);

test('flags entering the top band from outside it as a top debut', () => {
  const previous = chart({
    us: country('United States', [track(14, 'Artist A', 'Riser')]),
  });
  const current = chart({
    us: country('United States', [track(8, 'Artist A', 'Riser')]),
  });

  const items = computeWorklist({ current, previous, commentary: {} });

  expect(items).toHaveLength(1);
  expect(items[0].reason).toBe('top-debut');
});

test('skips a track that holds a stable rank below the top N', () => {
  const previous = chart({
    us: country('United States', [track(15, 'Artist A', 'Steady')]),
  });
  const current = chart({
    us: country('United States', [track(16, 'Artist A', 'Steady')]),
  });

  const items = computeWorklist({ current, previous, commentary: {} });

  expect(items).toEqual([]);
});

test('ignores tracks from invalid (failed) countries', () => {
  const current = chart({
    us: {
      name: 'United States',
      valid: false,
      tracks: [track(1, 'Artist A', 'Song A')],
    },
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items).toEqual([]);
});

test('sorts the worklist by best rank ascending', () => {
  const current = chart({
    us: country('United States', [
      track(9, 'Artist A', 'Third'),
      track(1, 'Artist B', 'First'),
      track(4, 'Artist C', 'Second'),
    ]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items.map((i) => i.name)).toEqual(['First', 'Second', 'Third']);
});

test('chartConfidence flags a lone-storefront placement as low', () => {
  const level = chartConfidence([{ cc: 'jp' }]);

  expect(level).toBe('low');
});

test('chartConfidence still flags a same-region pair as low (adjacency alone is thin)', () => {
  const level = chartConfidence([{ cc: 'jp' }, { cc: 'kr' }]);

  expect(level).toBe('low');
});

test('chartConfidence trusts a placement reaching across two regions', () => {
  const level = chartConfidence([{ cc: 'jp' }, { cc: 'us' }]);

  expect(level).toBe('ok');
});

test('chartConfidence trusts a broad same-region footprint of three countries', () => {
  const level = chartConfidence([{ cc: 'jp' }, { cc: 'kr' }, { cc: 'tw' }]);

  expect(level).toBe('ok');
});

test('flags a thin-market top placement with no breadth as low confidence', () => {
  const current = chart({
    jp: country('Japan', [track(1, 'Artist A', 'Deep Cut')]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items.map((i) => i.name)).toEqual(['Deep Cut']);
  expect(items[0].confidence).toBe('low');
});

test('flags a placement in two same-region storefronts as low confidence', () => {
  const current = chart({
    jp: country('Japan', [track(1, 'Artist A', 'Regional Quirk')]),
    kr: country('South Korea', [track(2, 'Artist A', 'Regional Quirk')]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items.map((i) => i.name)).toEqual(['Regional Quirk']);
  expect(items[0].confidence).toBe('low');
});

test('trusts a genuine broad mover charting across countries', () => {
  const current = chart({
    us: country('United States', [track(3, 'Artist A', 'Hit')]),
    de: country('Germany', [track(5, 'Artist A', 'Hit')]),
    kr: country('South Korea', [track(7, 'Artist A', 'Hit')]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items.map((i) => i.name)).toEqual(['Hit']);
  expect(items[0].confidence).toBe('ok');
});

test('keeps low-confidence items on the queue, after confident ones', () => {
  const current = chart({
    jp: country('Japan', [track(1, 'Artist A', 'Thin #1')]),
    us: country('United States', [track(8, 'Artist B', 'Broad Mover')]),
    kr: country('South Korea', [track(9, 'Artist B', 'Broad Mover')]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items.map((i) => i.name)).toEqual(['Broad Mover', 'Thin #1']);
  expect(items.map((i) => i.confidence)).toEqual(['ok', 'low']);
});

test("queues a country's stable gem for commentary even with no rank movement", () => {
  const previous = chart({
    kr: country('South Korea', [
      track(1, 'Artist A', 'Local Hit', 1),
      track(12, 'Artist B', 'Global Hit', 40),
    ]),
  });
  const current = chart({
    kr: country('South Korea', [
      track(1, 'Artist A', 'Local Hit', 1),
      track(12, 'Artist B', 'Global Hit', 40),
    ]),
  });

  const items = computeWorklist({ current, previous, commentary: {} });

  expect(items.map((i) => i.name)).toEqual(['Local Hit']);
  expect(items[0].reason).toBe('local-gem');
  expect(items[0].isGem).toBe(true);
});

test('queues a gem from past the eager rows as a gem, never as a new entry', () => {
  const eager = [track(11, 'Artist A', 'Global A', 40), track(12, 'Artist B', 'Global B', 38)];
  const deepGem = track(EAGER_TRACK_COUNT + 5, 'Artist C', 'Deep Local', 1);
  const previous = chart({ kr: country('South Korea', eager) });
  const current = chart({ kr: { ...country('South Korea', eager), localGem: deepGem } });

  const items = computeWorklist({ current, previous, commentary: {} });

  expect(items.map((i) => [i.name, i.reason, i.bestRank])).toEqual([
    ['Deep Local', 'local-gem', deepGem.rank],
  ]);
});

function stableChartsWithGem(gem: Track): { current: ChartFile; previous: ChartFile } {
  const tracks = () => [gem, track(12, 'Artist B', 'Global Hit', 40)];
  return {
    current: chart({ kr: country('South Korea', tracks()) }),
    previous: chart({ kr: country('South Korea', tracks()) }),
  };
}

function noStatedCauseDrops(gem: Track, noStatedCauseAt: Date): DropsStore {
  return {
    [commentaryKey('en', gem.artist, gem.name)]: {
      attempts: 0,
      reasons: [],
      noStatedCauseAt: noStatedCauseAt.toISOString(),
    },
  };
}

test('computeWorklist skips a stable gem whose no-stated-cause result is within the wait', () => {
  const gem = track(1, 'Artist A', 'Local Hit', 1);
  const { current, previous } = stableChartsWithGem(gem);
  const now = new Date('2026-11-28T00:00:00.000Z');
  const drops = noStatedCauseDrops(gem, new Date(now.getTime() - NO_STATED_CAUSE_WAIT_MS + 1));

  const items = computeWorklist({ current, previous, commentary: {}, drops, now });

  expect(items).toEqual([]);
});

test('computeWorklist re-queues a stable gem once the no-stated-cause wait has passed', () => {
  const gem = track(1, 'Artist A', 'Local Hit', 1);
  const { current, previous } = stableChartsWithGem(gem);
  const now = new Date('2026-11-28T00:00:00.000Z');
  const drops = noStatedCauseDrops(gem, new Date(now.getTime() - NO_STATED_CAUSE_WAIT_MS));

  const items = computeWorklist({ current, previous, commentary: {}, drops, now });

  expect(items.map((i) => i.name)).toEqual([gem.name]);
});

test('computeWorklist re-queues a no-stated-cause track that no longer moves once its wait has passed', () => {
  const steady = track(5, 'Artist A', 'Steady');
  const current = chart({ us: country('United States', [steady]) });
  const previous = chart({ us: country('United States', [steady]) });
  const now = new Date('2026-11-28T00:00:00.000Z');
  const drops = noStatedCauseDrops(steady, new Date(now.getTime() - NO_STATED_CAUSE_WAIT_MS));

  const items = computeWorklist({ current, previous, commentary: {}, drops, now });

  expect(items.map((i) => [i.name, i.reason])).toEqual([[steady.name, 'no-cause-retry']]);
});

test('computeWorklist skips a stable top-N track whose no-stated-cause result is within the wait', () => {
  const steady = track(5, 'Artist A', 'Steady');
  const current = chart({ us: country('United States', [steady]) });
  const previous = chart({ us: country('United States', [steady]) });
  const now = new Date('2026-11-28T00:00:00.000Z');
  const drops = noStatedCauseDrops(steady, new Date(now.getTime() - NO_STATED_CAUSE_WAIT_MS + 1));

  const items = computeWorklist({ current, previous, commentary: {}, drops, now });

  expect(items).toEqual([]);
});

test('computeWorklist leaves a no-stated-cause track below the top N off once its wait has passed', () => {
  const steady = track(40, 'Artist A', 'Steady');
  const current = chart({ us: country('United States', [steady]) });
  const previous = chart({ us: country('United States', [steady]) });
  const now = new Date('2026-11-28T00:00:00.000Z');
  const drops = noStatedCauseDrops(steady, new Date(now.getTime() - NO_STATED_CAUSE_WAIT_MS));

  const items = computeWorklist({ current, previous, commentary: {}, drops, now });

  expect(items).toEqual([]);
});

test('does not queue a fallback-tier gem picked from a market with no real local track', () => {
  const previous = chart({
    kr: country('South Korea', [
      track(11, 'Artist A', 'Global A', 40),
      track(12, 'Artist B', 'Global B', 38),
    ]),
  });
  const current = chart({
    kr: country('South Korea', [
      track(11, 'Artist A', 'Global A', 40),
      track(12, 'Artist B', 'Global B', 38),
    ]),
  });

  const items = computeWorklist({ current, previous, commentary: {} });

  expect(items).toEqual([]);
});

test('a local-gem sorts ahead of similarly thin non-gems despite a worse rank', () => {
  const current = chart({
    jp: country('Japan', [
      track(9, 'Artist A', 'Local Hit', 1),
      track(1, 'Artist B', 'Filler', 40),
    ]),
    kr: country('South Korea', [track(2, 'Artist C', 'Thin Mover')]),
  });

  const items = computeWorklist({ current, previous: null, commentary: {} });

  expect(items.map((i) => i.name)).toEqual(['Local Hit', 'Thin Mover', 'Filler']);
  expect(items[0].isGem).toBe(true);
});

test('a source-limited track returns at the end of the two-day wait', () => {
  const current = chart({ aa: country('Market', [track(1, 'Artist', 'Song')]) });
  const eligible = (age: number) =>
    computeWorklist({
      current,
      previous: null,
      commentary: {},
      now: NOW,
      drops: {
        'en:artist|song': { attempts: 1, reasons: ['grounding'], sourceLimitedAt: agedBy(age) },
      },
    });
  const wait = 48 * 60 * 60 * 1000;
  expect(eligible(wait - 1)).toEqual([]);
  expect(eligible(wait).map((item) => item.key)).toEqual(['en:artist|song']);
});

test('a withdrawn revision leaves the chart and returns to the queue without losing its replacement', () => {
  const key = commentaryKey('en', 'Artist', 'Song');
  const row = track(1, 'Artist', 'Song');
  const current = chart({ us: country('United States', [row]) });
  const rejected = card({ generatedAt: '2026-05-16T11:00:00.000Z' });
  const commentary = { [key]: rejected };
  const input = { current, previous: null, commentary, now: NOW };

  expect(bakeCommentary(current.countries, commentary, 'en', NOW)).toBe(0);
  expect(commentary[key]).toBe(rejected);
  expect(computeWorklist(input).map((item) => item.key)).toEqual([key]);

  row.commentary = rejected;
  bakeCommentary(current.countries, null, 'en', NOW);
  expect(row).not.toHaveProperty('commentary');

  commentary[key] = card();
  expect(bakeCommentary(current.countries, commentary, 'en', NOW)).toBe(1);
  expect(row.commentary).toEqual(commentary[key]);
  expect(computeWorklist(input)).toEqual([]);
});

test('serves the least covered upper charts before a broader hit or a deeper mover', () => {
  const current = chart({
    aa: country('Uncovered', [track(2, 'Artist', 'Local'), track(3, 'Artist', 'Mover')]),
    bb: country('Covered', [track(1, 'Artist', 'Broad'), track(2, 'Artist', 'Existing')]),
    cc: country('Also covered', [track(1, 'Artist', 'Broad'), track(2, 'Artist', 'Existing')]),
    dd: country('Covered too', [track(1, 'Artist', 'Broad'), track(2, 'Artist', 'Existing')]),
  });
  const commentary = storeWith(commentaryKey('en', 'Artist', 'Existing'));
  const items = computeWorklist({
    current,
    previous: chart({}),
    commentary,
    now: NOW,
    options: { topN: 2 },
  });
  expect(items.map((item) => item.name)).toEqual(['Local', 'Broad', 'Mover']);
});

test('credits a shared pick to each upper chart before choosing again, regardless of input order', () => {
  const countries = {
    aa: country('First', [track(1, 'Artist', 'Repeat'), track(2, 'Artist', 'Shared')]),
    bb: country('Second', [track(1, 'Artist', 'Repeat'), track(2, 'Artist', 'Shared')]),
    cc: country('Third', [track(2, 'Artist', 'Shared')]),
    dd: country('Fourth', [track(8, 'Artist', 'Local'), track(11, 'Artist', 'Shared')]),
  };
  for (const entries of [countries, Object.fromEntries(Object.entries(countries).reverse())]) {
    const items = computeWorklist({ current: chart(entries), previous: null, commentary: {} });
    expect(items.map((item) => item.name)).toEqual(['Shared', 'Local', 'Repeat']);
  }
});
