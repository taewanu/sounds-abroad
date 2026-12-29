import { expect, test, vi } from 'vitest';

import { fetchPublishedCharts } from '../crawl/published-charts';
import { copyObject, getJsonSnapshot, putJson } from '../lib/object-store';
import { draftWithCodex } from './draft';
import { groundEntry } from './ground';

vi.mock('../crawl/published-charts');
vi.mock('../lib/object-store');
vi.mock('./draft', async (original) => ({
  ...(await original<typeof import('./draft')>()),
  draftWithCodex: vi.fn(),
}));
vi.mock('./ground');

test('preview researches one uncovered track without private reads or writes', async () => {
  const generatedAt = '2020-01-01T00:00:00.000Z';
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
          { ...track, rank: 2, name: 'Covered market follow-up' },
          { ...track, rank: 3, name: 'Another' },
        ],
      },
      bb: {
        valid: true,
        name: 'Uncovered market',
        tracks: [{ ...track, rank: 8, name: 'Missing' }],
      },
    },
  });
  vi.mocked(draftWithCodex).mockResolvedValue({
    outcome: 'card',
    lead: 'A single released with the film.',
    tag: 'film release',
    sources: ['https://www.billboard.com/a', 'https://pitchfork.com/b'],
  });
  vi.mocked(groundEntry).mockResolvedValue({ grounded: true, reason: 'Supported.' });
  await import('./preview');
  expect(fetchPublishedCharts).toHaveBeenCalledExactlyOnceWith(
    'https://soundsabroad.app/api/charts',
    fetch,
  );
  expect(draftWithCodex).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Missing'));
  expect(groundEntry).toHaveBeenCalledOnce();
  expect(copyObject).not.toHaveBeenCalled();
  expect(getJsonSnapshot).not.toHaveBeenCalled();
  expect(putJson).not.toHaveBeenCalled();
});
