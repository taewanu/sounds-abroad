import { expect, test, vi } from 'vitest';

import { fetchPublishedCharts } from '../crawl/published-charts';
import { getJsonSnapshot, putJson } from '../lib/object-store';
import { draftWithCodex } from './draft';
import { judgeWithCodex } from './ground';

vi.mock('../crawl/published-charts');
vi.mock('../lib/object-store');
vi.mock('./codex', () => ({ MODEL: 'test', runCodex: vi.fn() }));
vi.mock('./draft', async (original) => ({
  ...(await original<typeof import('./draft')>()),
  draftWithCodex: vi.fn(),
}));
vi.mock('./ground');

test('preview researches one uncovered track without private reads or writes', async () => {
  const generatedAt = new Date().toISOString();
  const track = {
    artist: 'Artist',
    name: 'Covered',
    rank: 1,
    previewUrl: null,
    appleUrl: 'apple',
    artworkUrl: 'art',
    spotifyUrl: 'spotify',
  };
  vi.mocked(fetchPublishedCharts).mockResolvedValue({
    lastUpdated: generatedAt,
    countries: {
      aa: {
        valid: true,
        name: 'Market',
        tracks: [
          {
            ...track,
            commentary: {
              lead: 'Lead',
              tag: 'Cause',
              claim: 'why-charting',
              generatedAt,
              sources: ['https://example.org'],
            },
          },
          { ...track, rank: 2, name: 'Missing' },
          { ...track, rank: 3, name: 'Another' },
        ],
      },
    },
  });
  vi.mocked(draftWithCodex).mockResolvedValue({ outcome: 'no-stated-cause' });
  await import('./preview');
  expect(fetchPublishedCharts).toHaveBeenCalledExactlyOnceWith(
    'https://soundsabroad.app/api/charts',
    fetch,
  );
  expect(draftWithCodex).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Missing'));
  expect(judgeWithCodex).not.toHaveBeenCalled();
  expect(getJsonSnapshot).not.toHaveBeenCalled();
  expect(putJson).not.toHaveBeenCalled();
});
