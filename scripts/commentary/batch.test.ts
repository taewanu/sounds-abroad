import { mkdtempSync, rmdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import { CommentarySchema } from '../../src/lib/chart-schema';
import type { DraftReply, DraftClient } from '../../src/lib/drafting';
import type { GroundingClient } from '../../src/lib/grounding';
import { fetchPublishedCharts } from '../crawl/published-charts';
import { copyObject, getJson, getJsonSnapshot, putJson } from '../lib/object-store';
import { draftBatch, publishBatch, selectBatch } from './batch';
import { DROPS_PATHNAME, DropsStoreSchema, type DropsStore } from './drops';
import { fetchSourceText, SOURCE_LIMIT } from './ground';
import { lockPublisher } from './publisher-lock';
import { PUBLISHES_PATHNAME, PublishesStoreSchema, type PublishesStore } from './publishes';
import { repairWithCodex } from './repair';
import { scheduledRun } from './scheduled';
import { COMMENTARY_PATHNAME } from './upload-commentary';

vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  homedir: vi.fn(),
}));
vi.mock('../lib/object-store');
vi.mock('./repair', async (original) => ({
  ...(await original<typeof import('./repair')>()),
  repairWithCodex: vi.fn(),
}));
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
  vi.stubEnv('CHARTS_BLOB_URL', 'https://example.invalid/current.json');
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
  vi.mocked(repairWithCodex).mockResolvedValue({ revision: null });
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
  await publishBatch(selected, batch, { onWrite });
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

test('research and grounding distinguish dated popularity from ongoing demand', async () => {
  const { batch, selected } = await prepare();
  const research = drafter.mock.calls[0][0];
  const grounding = judge.mock.calls[0][0];
  for (const prompt of [research, grounding]) {
    expect(prompt).toContain(batch.generatedAt.slice(0, 10));
    expect(prompt).toContain('or what keeps people listening to it');
    expect(prompt).toContain('chronology alone');
    expect(prompt).toContain('another recording');
    expect(prompt).toContain(
      'Accept past popularity in the past tense with a sourced date in the lead',
    );
    expect(prompt).toContain('Never substitute a publication date for an event date');
    expect(prompt).toContain('Only claims of current chart movement or continuing demand');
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

test.each(['en:artist|track', 'en:artist|unselected'])(
  'rejects duplicate or unselected outcomes before writing',
  async (key) => {
    const { selected, batch } = await prepare();
    batch.noStatedCauseKeys.push(key);
    await expect(publishBatch(selected, batch)).rejects.toThrow('original selection');
    expect(putJson).not.toHaveBeenCalled();
  },
);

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

test('a grounded narrowing replaces the draft and keeps its metadata', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  drafter.mockResolvedValue({ ...card, detail: 'It debuted before the premiere.' });
  judge
    .mockResolvedValueOnce({ status: 'ungrounded', reason: 'Debut timing is unstated.' })
    .mockResolvedValueOnce({ status: 'grounded', reason: 'Supported.', model: 'final judge' });
  vi.mocked(repairWithCodex).mockResolvedValue({
    revision: { lead: card.lead!, tag: card.tag!, detail: null },
  });

  const { batch, selected } = await prepare();
  const key = selected[0].key;
  expect(batch.published[key]).toEqual({
    lead: card.lead,
    tag: card.tag,
    sources: card.sources,
    claim: 'why-charting',
    detail: undefined,
    generatedAt: batch.generatedAt,
  });
  expect(vi.mocked(repairWithCodex)).toHaveBeenCalledOnce();
  expect(vi.mocked(repairWithCodex).mock.calls[0][0]).toContain('Debut timing is unstated.');
  expect(fetchSourceText).toHaveBeenCalledTimes(2);
  expect(judge).toHaveBeenCalledTimes(2);
  expect(judge.mock.calls[1][0]).toContain('<original-claim>');
  expect(judge.mock.calls[1][0]).toContain('Reject any changed recording, new fact');
  expect(judge.mock.calls[1][0]).toContain(
    'If any specific detail is new, answer ungrounded even when the source explicitly supports it.',
  );
  expect(vi.mocked(repairWithCodex).mock.calls[0][0]).toContain(
    'A campaign cannot be attributed to a specific platform unless the original claim named that platform.',
  );
  expect(judge.mock.calls[0][0].split('<source-text>')[1]).toBe(
    judge.mock.calls[1][0].split('<source-text>')[1],
  );
  expect(batch).toMatchObject({
    judgeCalls: 2,
    repairCalls: 1,
    repairFailures: 0,
    judgeFailures: 0,
    dropped: [],
  });
  expect(batch.answeredBy[key]).toEqual({ drafter: 'drafter', judge: 'final judge' });
  expect(log).toHaveBeenCalledWith(
    expect.stringContaining('grounding rejected the original: Debut timing is unstated.'),
  );
  expect(log).toHaveBeenCalledWith(`  Accepted lead: ${card.lead!}`);
  expect(log).toHaveBeenCalledWith(`  Accepted tag: ${card.tag!}`);
  await publishBatch(selected, batch);
  const body = vi.mocked(putJson).mock.calls.find(([path]) => path === COMMENTARY_PATHNAME)?.[1];
  expect(JSON.parse(body!)).not.toHaveProperty([key, 'detail']);
});

test.each([
  { lead: card.lead!, tag: card.tag!, detail: null },
  { lead: '  A SINGLE  released with the film.  ', tag: 'Film Release', detail: ' ' },
])('never rejudges unchanged wording (%j)', async (revision) => {
  judge.mockResolvedValue({ status: 'ungrounded', reason: 'Unsupported.' });
  vi.mocked(repairWithCodex).mockResolvedValue({ revision });
  const { batch } = await prepare();
  expect(batch).toMatchObject({ judgeCalls: 1, repairCalls: 1, repairFailures: 0, published: {} });
  expect(batch.dropped).toHaveLength(1);
  expect(judge).toHaveBeenCalledOnce();
});

test.each([
  { lead: 'A single released with the film in 2025.', tag: 'film release', detail: null },
  { lead: 'A single released with the film on TikTok.', tag: 'film release', detail: null },
  { lead: card.lead!, tag: 'Amazon release', detail: null },
])('a revision cannot introduce previously absent specific terms (%j)', async (revision) => {
  judge.mockResolvedValue({ status: 'ungrounded', reason: 'Unsupported.' });
  vi.mocked(repairWithCodex).mockResolvedValue({ revision });
  const { batch } = await prepare();
  expect(batch).toMatchObject({ judgeCalls: 1, repairCalls: 1, published: {} });
  expect(batch.dropped).toHaveLength(1);
});

test('another editorial rejection spends one gate attempt without a second repair', async () => {
  judge.mockResolvedValue({ status: 'ungrounded', reason: 'The timing is unstated.' });
  vi.mocked(repairWithCodex).mockResolvedValue({
    revision: { lead: 'The single came out with the premiere.', tag: 'film release', detail: null },
  });
  const batch = await run();
  expect(batch).toMatchObject({ judgeCalls: 2, repairCalls: 1, judgeFailures: 0, published: {} });
  const ledger = DropsStoreSchema.parse(JSON.parse(vi.mocked(putJson).mock.calls[0][1]));
  expect(ledger['en:artist|track']).toMatchObject({ attempts: 1 });
});

test.each([
  { status: 'error', reason: 'Offline.' },
  { status: 'grounded', reason: ' ' },
  { status: 'ungrounded', reason: '' },
  { status: 'unknown', reason: 'Unsupported.' },
])(
  'an unusable rejudge defers the track without spending a gate attempt (%j)',
  async (unusable) => {
    judge
      .mockResolvedValueOnce({ status: 'ungrounded', reason: 'Unsupported qualifier.' })
      .mockResolvedValueOnce(unusable);
    vi.mocked(repairWithCodex).mockResolvedValue({
      revision: { lead: 'The single came out with the film.', tag: 'film release', detail: null },
    });

    const { batch, selected } = await prepare();
    expect(batch).toMatchObject({
      judgeCalls: 2,
      repairCalls: 1,
      judgeFailures: 1,
      dropped: [],
      published: {},
    });
    await expect(publishBatch(selected, batch)).rejects.toThrow('Judge failed');
    expect(putJson).not.toHaveBeenCalled();
  },
);

test('a repair invocation failure retains one completed editorial rejection', async () => {
  judge.mockResolvedValue({ status: 'ungrounded', reason: 'Unsupported qualifier.' });
  vi.mocked(repairWithCodex).mockRejectedValue(new Error('Offline'));
  const batch = await run();
  expect(batch).toMatchObject({
    judgeCalls: 1,
    repairCalls: 1,
    repairFailures: 1,
    judgeFailures: 0,
    published: {},
  });
  expect(batch.dropped).toEqual([
    { key: 'en:artist|track', reasons: ['grounding: Unsupported qualifier.'] },
  ]);
});

test.each([
  { status: 'uncertain', reason: 'Ambiguous.' },
  { status: 'ungrounded', reason: '' },
  { status: 'error', reason: 'Offline.' },
])('does not repair a non-substantive judgment (%j)', async (verdict) => {
  judge.mockResolvedValue(verdict);
  const { batch } = await prepare();
  expect(batch.repairCalls).toBe(0);
  expect(judge).toHaveBeenCalledOnce();
  expect(repairWithCodex).not.toHaveBeenCalled();
});

test('does not repair when any original citation failed to load', async () => {
  vi.mocked(fetchSourceText).mockResolvedValueOnce(null);
  judge.mockResolvedValue({ status: 'ungrounded', reason: 'Insufficient evidence.' });
  const { batch } = await prepare();
  expect(batch.repairCalls).toBe(0);
  expect(judge).toHaveBeenCalledOnce();
  expect(repairWithCodex).not.toHaveBeenCalled();
});

test.each([
  { lead: ' ', tag: 'film release', detail: null },
  { lead: 'The single came out with the film.', tag: ' ', detail: null },
])('a revision with blank required text never reaches the judge (%j)', async (revision) => {
  judge.mockResolvedValue({ status: 'ungrounded', reason: 'Unsupported qualifier.' });
  vi.mocked(repairWithCodex).mockResolvedValue({ revision });
  const { batch } = await prepare();
  expect(batch).toMatchObject({ judgeCalls: 1, repairCalls: 1, repairFailures: 1, published: {} });
  expect(batch.dropped).toHaveLength(1);
});

test('a proposed revision containing lyric-shaped text fails the local gate before rejudging', async () => {
  judge.mockResolvedValue({ status: 'ungrounded', reason: 'Unsupported qualifier.' });
  vi.mocked(repairWithCodex).mockResolvedValue({
    revision: {
      lead: 'The hook repeats "na na na la la oh oh my my my".',
      tag: 'film release',
      detail: null,
    },
  });
  const { batch } = await prepare();
  expect(batch).toMatchObject({ judgeCalls: 1, repairCalls: 1, published: {} });
  expect(batch.dropped).toHaveLength(1);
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
  expect(repairWithCodex).not.toHaveBeenCalled();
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

describe('scheduled publication', () => {
  beforeEach(() => {
    const home = mkdtempSync(join(tmpdir(), 'commentary-test-'));
    vi.mocked(homedir).mockReturnValue(home);
    return () => rmdirSync(home);
  });

  test('a manual writer blocks selection and research until it releases the lock', async () => {
    {
      using _lock = lockPublisher();
      expect(await scheduledRun([], drafter, judge)).toMatchObject({ status: 'lock', writes: 0 });
      expect(fetchPublishedCharts).not.toHaveBeenCalled();
      expect(drafter).not.toHaveBeenCalled();
    }
    expect(await scheduledRun([], drafter, judge)).toMatchObject({
      status: 'ok',
      published: 1,
      writes: 3,
    });
  });

  test('rejects invalid overrides and caps the default batch even when more tracks qualify', async () => {
    expect(await scheduledRun(['--limit', '51'], drafter, judge)).toMatchObject({
      status: 'configuration',
    });
    expect(fetchPublishedCharts).not.toHaveBeenCalled();
    const charts = await fetchPublishedCharts('fixture');
    if (!charts) throw new Error('Missing fixture.');
    const [first] = charts.countries.aa.tracks;
    charts.countries.aa.tracks = Array.from({ length: 6 }, (_, i) => ({
      ...first,
      name: String(i),
      rank: i + 1,
    }));
    drafter.mockResolvedValue({ outcome: 'no-stated-cause', model: 'drafter' });
    expect(await scheduledRun([], drafter, judge)).toMatchObject({
      status: 'ok',
      selected: 5,
      noCause: 5,
      published: 0,
      writes: 1,
    });
    expect(drafter).toHaveBeenCalledTimes(5);
    expect(judge).not.toHaveBeenCalled();
  });

  test('a bounded scheduled limit increases research and reports pre-publication coverage', async () => {
    const charts = await fetchPublishedCharts('fixture');
    if (!charts) throw new Error('Missing fixture.');
    const [first] = charts.countries.aa.tracks;
    const visible = CommentarySchema.parse({
      ...card,
      claim: 'why-charting',
      generatedAt: charts.lastUpdated,
    });
    const covered = { ...first, name: 'Covered', commentary: visible };
    charts.countries.aa.tracks = [
      covered,
      ...Array.from({ length: 9 }, (_, i) => ({
        ...first,
        name: String(i),
        rank: i + 2,
      })),
    ];
    charts.countries.bb = { ...charts.countries.aa, tracks: [{ ...covered, name: 'Alias' }] };
    vi.mocked(getJson).mockImplementation(async (key) =>
      key === COMMENTARY_PATHNAME
        ? {
            'en:artist|covered': visible,
            'en:artist|alias': visible,
          }
        : null,
    );
    drafter.mockResolvedValue({ outcome: 'no-stated-cause', model: 'drafter' });
    expect(await scheduledRun(['--limit', '8'], drafter, judge)).toMatchObject({
      status: 'ok',
      limit: 8,
      selected: 8,
      eligible: 9,
      coverage: {
        snapshotAt: charts.lastUpdated,
        keys: 2,
        distinctTexts: 1,
        topTenMarkets: 2,
        topTenRows: 2,
      },
      noCause: 8,
      published: 0,
      writes: 1,
    });
    expect(drafter).toHaveBeenCalledTimes(8);
  });

  test.each(['card', 'no-stated-cause'] as const)(
    'records only eligible outcomes when a %s key leaves the worklist during research',
    async (outcome) => {
      await raiseNewTrack();
      const charts = await fetchPublishedCharts('fixture');
      if (!charts) throw new Error('Missing fixture.');
      drafter.mockImplementationOnce(async () => {
        charts.countries.aa.tracks = charts.countries.aa.tracks.filter(
          ({ name }) => name !== 'Arrival',
        );
        return outcome === 'card' ? card : { outcome, model: 'drafter' };
      });
      expect(await scheduledRun(['--limit', '8'], drafter, judge)).toMatchObject({
        status: 'partial',
        selected: 2,
        stale: 1,
        published: 1,
        writes: 3,
      });
      expect(putJson).toHaveBeenCalledWith(DROPS_PATHNAME, '{}', null);
      const upload = vi.mocked(putJson).mock.calls.find(([path]) => path === COMMENTARY_PATHNAME);
      expect(upload?.[1]).toContain('en:artist|track');
      expect(upload?.[1]).not.toContain('en:artist|arrival');
    },
  );

  test('reports an entirely stale batch without spending attempts', async () => {
    drafter.mockImplementation(async () => {
      vi.mocked(getJson).mockImplementation(async (key) =>
        key === DROPS_PATHNAME ? { 'en:artist|track': { attempts: 2, reasons: [] } } : null,
      );
      return card;
    });
    expect(await scheduledRun([], drafter, judge)).toMatchObject({
      status: 'partial',
      selected: 1,
      stale: 1,
      published: 0,
      writes: 0,
    });
    expect(putJson).not.toHaveBeenCalled();
  });

  test('an empty queue succeeds while failed research leaves the queue untouched', async () => {
    drafter.mockRejectedValue(new Error('offline'));
    expect(await scheduledRun([], drafter, judge)).toMatchObject({
      status: 'research',
      draftFailures: 1,
      writes: 0,
    });
    vi.mocked(getJson).mockImplementation(async (key) =>
      key === DROPS_PATHNAME ? { 'en:artist|track': { attempts: 2, reasons: [] } } : null,
    );
    expect(await scheduledRun([], drafter, judge)).toMatchObject({
      status: 'ok',
      selected: 0,
      writes: 0,
    });
    expect(putJson).not.toHaveBeenCalled();
  });

  test.each([1, 2])('fails closed when configured previous chart read %i fails', async (failAt) => {
    vi.stubEnv('CHARTS_PREV_BLOB_URL', 'https://example.invalid/previous.json');
    const current = await fetchPublishedCharts('fixture');
    let reads = 0;
    vi.mocked(fetchPublishedCharts).mockImplementation(async (url) =>
      url === 'https://example.invalid/previous.json' && ++reads === failAt ? null : current,
    );
    expect(await scheduledRun([], drafter, judge)).toMatchObject({
      status: 'previous',
      published: 0,
      writes: 0,
    });
    expect(putJson).not.toHaveBeenCalled();
  });

  test('a judge outage after a completed search reports partial results', async () => {
    await raiseNewTrack();
    drafter.mockResolvedValueOnce({ outcome: 'no-stated-cause', model: 'drafter' });
    judge.mockRejectedValue(new Error('offline'));
    expect(await scheduledRun([], drafter, judge)).toMatchObject({
      status: 'partial',
      noCause: 1,
      judgeFailures: 1,
      published: 0,
      writes: 1,
    });
  });

  test('reports an unavailable judge without consuming attempts or publishing', async () => {
    judge.mockRejectedValue(new Error('offline'));
    const result = await scheduledRun([], drafter, judge);
    expect(result).toMatchObject({
      status: 'research',
      judgeCalls: 1,
      judgeFailures: 1,
      published: 0,
      writes: 0,
    });
    expect(putJson).not.toHaveBeenCalled();
  });

  test('reports partial research failure without discarding a verified card', async () => {
    await raiseNewTrack();
    drafter.mockRejectedValueOnce(new Error('offline'));
    expect(await scheduledRun([], drafter, judge)).toMatchObject({
      status: 'partial',
      selected: 2,
      draftFailures: 1,
      published: 1,
      writes: 3,
    });
  });

  test('a failed final write reports no publication, omits diagnostics and releases the lock', async () => {
    vi.mocked(putJson).mockImplementation(async (key) => {
      if (key === COMMENTARY_PATHNAME) throw new Error('private detail');
      return key;
    });
    const result = await scheduledRun([], drafter, judge);
    expect(result).toMatchObject({ status: 'publication', published: 0, writes: 2 });
    expect(JSON.stringify(result)).not.toContain('private detail');
    using _lock = lockPublisher();
  });
});
