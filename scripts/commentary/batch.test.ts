import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { DraftReply, DraftClient } from '../../src/lib/drafting';
import type { GroundingClient } from '../../src/lib/grounding';
import { fetchPublishedCharts } from '../crawl/published-charts';
import { copyObject, getJson, getJsonSnapshot, putJson } from '../lib/object-store';
import { draftBatch, publishBatch, selectBatch } from './batch';
import { DROPS_PATHNAME, DropsStoreSchema, type DropsStore } from './drops';
import { fetchSourceText, SOURCE_LIMIT } from './ground';
import { PUBLISHES_PATHNAME, PublishesStoreSchema, type PublishesStore } from './publishes';
import { COMMENTARY_PATHNAME } from './upload-commentary';

vi.mock('../lib/object-store');
vi.mock('../crawl/published-charts');
vi.mock('./ground', async (original) => ({
  ...(await original<typeof import('./ground')>()),
  fetchSourceText: vi.fn(),
}));

const card: DraftReply = {
  outcome: 'card',
  model: 'drafter',
  lead: 'A single released with the film.',
  tag: 'film release',
  sources: ['https://www.billboard.com/a', 'https://pitchfork.com/b'],
};
const drafter = vi.fn<DraftClient>();
const judge = vi.fn<GroundingClient>();
const onWrite = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CHARTS_BLOB_URL', 'configured');
  vi.stubEnv('CHARTS_PREV_BLOB_URL', '');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network disabled')));
  vi.mocked(fetchPublishedCharts).mockResolvedValue({
    lastUpdated: new Date().toISOString(),
    countries: {
      aa: {
        name: 'Market',
        valid: true,
        tracks: [
          {
            rank: 1,
            artist: 'Artist',
            name: 'Track',
            previewUrl: null,
            artworkUrl: 'art',
            appleUrl: 'apple',
            spotifyUrl: 'spotify',
          },
        ],
      },
    },
  });
  vi.mocked(getJson).mockResolvedValue(null);
  vi.mocked(getJsonSnapshot).mockImplementation(async (key) => {
    const value = await getJson(key);
    return { value, etag: value === null ? null : 'current-version' };
  });
  drafter.mockResolvedValue(card);
  vi.mocked(fetchSourceText).mockResolvedValue('The single came out with the film.');
  judge.mockResolvedValue({
    status: 'grounded',
    model: 'judge',
    reason: 'Supported.',
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function prepare(limit = 1) {
  const { selected } = await selectBatch({ limit });
  const batch = await draftBatch(selected, drafter, judge);
  return { selected, batch };
}

async function run(limit = 1) {
  const { selected, batch } = await prepare(limit);
  await publishBatch(selected, batch, onWrite);
  return batch;
}

test('a filtered batch credits active cards but ignores excluded picks', async () => {
  const current = (await fetchPublishedCharts('configured'))!;
  const market = current.countries.aa;
  const track = market.tracks[0];
  market.tracks.push({ ...track, rank: 8, name: 'Target local' });
  current.countries.bb = {
    ...market,
    tracks: [
      { ...track, name: 'Existing' },
      { ...track, rank: 2, name: 'Target repeat' },
    ],
  };
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === COMMENTARY_PATHNAME
      ? {
          'en:artist|existing': {
            ...card,
            claim: 'why-charting',
            generatedAt: current.lastUpdated,
          },
        }
      : null,
  );
  const { selected } = await selectBatch({ limit: 1, grep: 'target' });
  expect(selected.map((item) => item.name)).toEqual(['Target local']);
});

test('research and grounding use the same recording and date for evidence of current movement', async () => {
  const { batch, selected } = await prepare();
  const research = drafter.mock.calls[0][0];
  const grounding = judge.mock.calls[0][0];
  for (const prompt of [research, grounding]) {
    expect(prompt).toContain(batch.generatedAt.slice(0, 10));
    expect(prompt).toContain('current chart movement');
    expect(prompt).toContain('chronology alone');
    expect(prompt).toContain('another recording');
    expect(prompt).toContain('past popularity');
  }
  expect(research).toContain(`<track-name>${selected[0].name}</track-name>`);
  expect(research).toContain(`<track-artist>${selected[0].artist}</track-artist>`);
  expect(grounding).toContain(`<track-key>${selected[0].key}</track-key>`);
  expect(grounding).toContain('<source-text>The single came out with the film.');
});

test('publication counts every confirmed write including the backup', async () => {
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === COMMENTARY_PATHNAME ? { legacy: {} } : null,
  );
  await run();
  expect(copyObject).toHaveBeenCalledExactlyOnceWith(
    COMMENTARY_PATHNAME,
    expect.stringMatching(/^commentary\/v1\/backups\//),
  );
  expect(putJson).toHaveBeenCalledTimes(3);
  expect(onWrite).toHaveBeenCalledTimes(4);
  expect(judge).toHaveBeenCalledOnce();
});

test('an empty queue spends no calls or writes and reports a normal zero', async () => {
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === DROPS_PATHNAME ? { 'en:artist|track': { attempts: 2, reasons: [] } } : null,
  );
  await run();
  expect(putJson).not.toHaveBeenCalled();
  expect(drafter).not.toHaveBeenCalled();
  expect(judge).not.toHaveBeenCalled();
});

test('no stated cause writes only the retry ledger', async () => {
  drafter.mockResolvedValue({ outcome: 'no-stated-cause', model: 'drafter' });
  await run();
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    DROPS_PATHNAME,
    expect.stringContaining('noStatedCauseAt'),
    null,
  );
});

test('all failed drafts stop before publication', async () => {
  drafter.mockRejectedValue(new Error('offline'));
  await expect(run()).rejects.toThrow('Every draft failed');
  expect(putJson).not.toHaveBeenCalled();
});

test('a newly exhausted key cannot be published from an earlier selection', async () => {
  const { selected, batch } = await prepare();
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === DROPS_PATHNAME ? { 'en:artist|track': { attempts: 2, reasons: [] } } : null,
  );
  await expect(publishBatch(selected, batch)).rejects.toThrow('worklist');
  expect(putJson).not.toHaveBeenCalled();
});

test('a failed final upload reports only completed writes and never claims publication', async () => {
  vi.mocked(putJson).mockImplementation(async (key) => {
    if (key === COMMENTARY_PATHNAME) throw new Error('offline');
    return key;
  });
  await expect(run()).rejects.toThrow('offline');
  expect(onWrite).toHaveBeenCalledTimes(2);
});

test('a rejected judgment updates the drop ledger without touching the live cards', async () => {
  judge.mockResolvedValue({
    status: 'ungrounded',
    model: 'judge',
    reason: 'Insufficient evidence.',
  });
  await run();
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    DROPS_PATHNAME,
    expect.stringContaining('grounding'),
    null,
  );
});

async function raiseNewTrack() {
  const charts = await fetchPublishedCharts('fixture');
  if (!charts) throw new Error('Missing fixture.');
  const tracks = charts.countries.aa.tracks;
  tracks[0].rank = 2;
  tracks.unshift({ ...tracks[0], rank: 1, name: 'Arrival' });
}

test('an originally selected track remains eligible when another moves ahead of the batch limit', async () => {
  const { selected, batch } = await prepare();
  await raiseNewTrack();
  await publishBatch(selected, batch);
  expect(putJson).toHaveBeenCalledWith(
    COMMENTARY_PATHNAME,
    expect.stringContaining('en:artist|track'),
    null,
  );
});

test('the empty selection stays a successful zero when the worklist grows during research', async () => {
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === DROPS_PATHNAME ? { 'en:artist|track': { attempts: 2, reasons: [] } } : null,
  );
  const { selected, batch } = await prepare();
  await raiseNewTrack();
  await publishBatch(selected, batch);
  expect(putJson).not.toHaveBeenCalled();
});

test('a judge outage fails the run without spending gate attempts', async () => {
  judge.mockResolvedValue({
    status: 'error',
    reason: 'Judge invocation failed.',
  });
  await expect(run()).rejects.toThrow(/judge/i);
  expect(putJson).not.toHaveBeenCalled();
});

test('a failed judge call leaves its key eligible while a valid judgment still publishes', async () => {
  await raiseNewTrack();
  judge
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValue({ status: 'grounded', reason: 'Supported.', model: 'judge' });
  const batch = await run(2);
  expect(batch.judgeFailures).toBe(1);
  expect(Object.keys(batch.published)).toHaveLength(1);
  expect(putJson).toHaveBeenCalledWith(DROPS_PATHNAME, '{}', null);
});

test('a judge outage still records independent no-cause results', async () => {
  await raiseNewTrack();
  drafter
    .mockResolvedValueOnce({ outcome: 'no-stated-cause', model: 'drafter' })
    .mockResolvedValue(card);
  judge.mockResolvedValue({
    status: 'error',
    reason: 'Unavailable.',
  });
  await expect(run(2)).rejects.toThrow(/judge/i);
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    DROPS_PATHNAME,
    expect.stringContaining('noStatedCauseAt'),
    null,
  );
  expect(onWrite).toHaveBeenCalledOnce();
});

test('a local draft preserves a card published during research', async () => {
  const selection = await selectBatch({ limit: 1 });
  const batch = await draftBatch(selection.selected, drafter, judge);
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === COMMENTARY_PATHNAME ? { concurrent: { lead: 'Other run' } } : null,
  );
  await publishBatch(selection.selected, batch);
  const upload = vi.mocked(putJson).mock.calls.find(([path]) => path === COMMENTARY_PATHNAME);
  expect(upload?.[1]).toContain('Other run');
  expect(upload?.[2]).toBe('current-version');
});

test('a rejected card write preserves the models recorded by a concurrent publisher', async () => {
  const { selected, batch } = await prepare();
  const key = 'en:artist|track';
  const winner = { judge: 'other judge', publishedAt: new Date().toISOString() };
  let ledger: PublishesStore = { [key]: winner };
  vi.mocked(getJson).mockImplementation(async (path) =>
    path === PUBLISHES_PATHNAME ? ledger : null,
  );
  vi.mocked(putJson).mockImplementation(async (path, body) => {
    if (path === PUBLISHES_PATHNAME) ledger = PublishesStoreSchema.parse(JSON.parse(body));
    if (path === COMMENTARY_PATHNAME) throw new Error('precondition failed');
    return path;
  });
  await expect(publishBatch(selected, batch)).rejects.toThrow('precondition failed');
  expect(ledger[key]).toEqual(winner);
});

test('a limited source lets the next single-track batch advance without charging a retry', async () => {
  await raiseNewTrack();
  const started = new Date('2026-05-11T09:00:00.000Z');
  const recorded = new Date('2026-05-11T09:08:00.000Z');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(started);
  drafter.mockImplementationOnce(async () => {
    vi.setSystemTime(recorded);
    return card;
  });
  const deferred = 'en:artist|arrival';
  const prior = { attempts: 1, reasons: ['grounding'] };
  let ledger: DropsStore = { [deferred]: prior };
  vi.mocked(getJson).mockImplementation(async (key) => (key === DROPS_PATHNAME ? ledger : null));
  vi.mocked(putJson).mockImplementation(async (key, body) => {
    if (key === DROPS_PATHNAME) ledger = DropsStoreSchema.parse(JSON.parse(body));
    return key;
  });
  vi.mocked(fetchSourceText).mockResolvedValueOnce(SOURCE_LIMIT);
  judge.mockResolvedValueOnce({ status: 'ungrounded', reason: 'Insufficient evidence.' });
  const first = await run();
  expect(first.generatedAt).toBe(started.toISOString());
  expect(ledger[deferred]).toEqual({ ...prior, sourceLimitedAt: recorded.toISOString() });
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    DROPS_PATHNAME,
    expect.any(String),
    'current-version',
  );
  vi.setSystemTime(new Date('2026-05-13T09:00:00.000Z'));
  const second = await run();
  expect(Object.keys(second.published)).toEqual(['en:artist|track']);
  expect(ledger[deferred]).toEqual({ ...prior, sourceLimitedAt: recorded.toISOString() });
});

test('limited evidence still allows a card supported by another source', async () => {
  vi.mocked(fetchSourceText).mockResolvedValueOnce(SOURCE_LIMIT);
  const batch = await run();
  expect(Object.keys(batch.published)).toHaveLength(1);
  expect(batch.sourceLimitedKeys).toEqual([]);
});

test('a batch with only limited sources records just the deferral without judging', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.mocked(fetchSourceText).mockResolvedValue(SOURCE_LIMIT);
  const batch = await run();
  expect(judge).not.toHaveBeenCalled();
  expect(putJson).toHaveBeenCalledExactlyOnceWith(DROPS_PATHNAME, expect.any(String), null);
  expect(JSON.parse(vi.mocked(putJson).mock.calls[0][1])).toEqual({
    'en:artist|track': { attempts: 0, reasons: [], sourceLimitedAt: batch.generatedAt },
  });
});
