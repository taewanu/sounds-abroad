import { expect, test } from 'vitest';

import type { ChartFile } from '../../src/lib/chart-schema';
import { fetchPublishedCharts } from './published-charts';

const URL = 'https://blob/charts/v1/charts.json';

function validChartFile(): ChartFile {
  return {
    lastUpdated: '2026-05-14T12:00:00.000Z',
    countries: {
      kr: {
        name: 'South Korea',
        valid: true,
        tracks: [
          {
            rank: 1,
            name: 'song',
            artist: 'artist',
            previewUrl: 'https://audio-ssl.itunes.apple.com/1.m4a',
            artworkUrl: 'https://is1-ssl.mzstatic.com/1/600x600bb.jpg',
            appleUrl: 'https://music.apple.com/kr/1',
            spotifyUrl: 'https://open.spotify.com/search/song',
          },
        ],
      },
    },
  };
}

function fakeFetch(response: { ok?: boolean; status?: number; body: string }): typeof fetch {
  return async () =>
    new Response(response.body, {
      status: response.status ?? (response.ok === false ? 500 : 200),
    });
}

test('returns the parsed payload on a valid response', async () => {
  const chartFile = validChartFile();

  const result = await fetchPublishedCharts(URL, fakeFetch({ body: JSON.stringify(chartFile) }));

  expect(result).toEqual(chartFile);
});

test('strips playlist fields the chart shape no longer carries, so a carried playlist publishes without them', async () => {
  const chartFile = validChartFile();
  const playlist = { id: 'pl.48229b41bbfc47d7af39dae8e8b5276e', name: 'playlist' };
  const writtenBefore = {
    ...chartFile,
    countries: {
      kr: {
        ...chartFile.countries.kr,
        playlists: [
          {
            ...playlist,
            appleUrl: `https://music.apple.com/kr/playlist/x/${playlist.id}`,
            artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/1/600x600bb.jpg',
            genres: [{ name: 'K-Pop', count: 1 }],
            trackCount: 1,
            spread: 1,
          },
        ],
        playlistsValid: true,
      },
    },
  };

  const result = await fetchPublishedCharts(
    URL,
    fakeFetch({ body: JSON.stringify(writtenBefore) }),
  );

  expect(result?.countries.kr.playlists).toStrictEqual([playlist]);
});

test('returns null on a non-OK response', async () => {
  const result = await fetchPublishedCharts(
    URL,
    fakeFetch({ ok: false, status: 404, body: 'Not Found' }),
  );

  expect(result).toBeNull();
});

test('returns null on invalid JSON', async () => {
  const result = await fetchPublishedCharts(URL, fakeFetch({ body: '<html>nope</html>' }));

  expect(result).toBeNull();
});

test('returns null on schema mismatch', async () => {
  const result = await fetchPublishedCharts(
    URL,
    fakeFetch({ body: JSON.stringify({ lastUpdated: 'nope', countries: 5 }) }),
  );

  expect(result).toBeNull();
});

test('returns null when fetch rejects', async () => {
  const failingFetch: typeof fetch = async () => {
    throw new TypeError('network down');
  };

  const result = await fetchPublishedCharts(URL, failingFetch);

  expect(result).toBeNull();
});
