import { afterEach, expect, test, vi } from 'vitest';

import { emptyCountry, type ChartFile, type PlaylistFile } from '../../src/lib/chart-schema';
import { putJson } from '../lib/object-store';
import { dataCacheEntrySize } from './data-cache-entry';
import { uploadCharts, uploadPlaylistFile } from './upload-blob';

vi.mock('../lib/object-store', async () => {
  const actual = await vi.importActual<typeof import('../lib/object-store')>('../lib/object-store');
  return { ...actual, putJson: vi.fn(async () => 'https://store.test/charts') };
});

const putJsonMock = vi.mocked(putJson);

afterEach(() => {
  vi.restoreAllMocks();
  putJsonMock.mockClear();
});

test('reports the data-cache entry size of the body it published', async () => {
  const chartFile: ChartFile = {
    lastUpdated: '2026-11-28T00:00:00.000Z',
    countries: { zz: emptyCountry('Empty') },
  };

  const { entrySize } = await uploadCharts(chartFile, 'outgoing-version', '2026-11-27');
  expect(putJsonMock).toHaveBeenCalledWith(
    'charts/v1/charts.json',
    JSON.stringify(chartFile),
    'outgoing-version',
    { 'expansion-date': '2026-11-27' },
  );

  const published = putJsonMock.mock.calls[0][1];
  expect(published).toBe(JSON.stringify(chartFile));
  expect(entrySize).toBe(dataCacheEntrySize(published));
});

test('keys a playlist file under its country, then its id', async () => {
  const countryCode = 'aa';
  const file: PlaylistFile = {
    id: 'pl.shared',
    lastUpdated: '2026-11-28T00:00:00.000Z',
    tracks: [],
  };

  await uploadPlaylistFile(countryCode, file);

  expect(putJsonMock).toHaveBeenCalledWith(
    `charts/v1/playlists/${countryCode}/${file.id}.json`,
    JSON.stringify(file),
  );
});

test('the live writer refuses a chart that would prevent the next crawl from starting', async () => {
  await expect(
    uploadCharts({ lastUpdated: '2026-12-01T00:00:00Z', countries: {} }, null, undefined),
  ).rejects.toThrow();
  expect(putJsonMock).not.toHaveBeenCalled();
});
