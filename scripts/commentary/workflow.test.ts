import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { claudeStdout } from '../../src/lib/__fixtures__/claude-stdout';
import type { DraftReply } from '../../src/lib/drafting';
import { fetchPublishedCharts } from '../crawl/published-charts';
import { copyObject, getJson, getJsonSnapshot, putJson } from '../lib/object-store';
import { draftBatch, publishBatch, selectBatch } from './batch';
import { createClaudeDrafter } from './draft';
import { DROPS_PATHNAME } from './drops';
import { createClaudeJudge, fetchSourceText } from './ground';
import { PUBLISHES_PATHNAME, PublishesStoreSchema, type PublishesStore } from './publishes';
import { COMMENTARY_PATHNAME } from './upload-commentary';
import { runWorkflow } from './workflow';

vi.mock('../lib/object-store');
vi.mock('../crawl/published-charts');
vi.mock('./draft', async (original) => ({
  ...(await original<typeof import('./draft')>()),
  createClaudeDrafter: vi.fn(),
}));
vi.mock('./ground', async (original) => ({
  ...(await original<typeof import('./ground')>()),
  createClaudeJudge: vi.fn(),
  fetchSourceText: vi.fn(),
}));

const card: DraftReply = {
  outcome: 'card',
  model: 'drafter',
  lead: 'A single released with the film.',
  tag: 'film release',
  sources: ['https://www.billboard.com/a', 'https://pitchfork.com/b'],
};
let dir: string;
const summary = () => readFile(join(dir, 'summary.md'), 'utf8');

beforeEach(async () => {
  vi.resetAllMocks();
  dir = await mkdtemp(join(tmpdir(), 'commentary-'));
  for (const env of [
    'CHARTS_BLOB_URL',
    'R2_PUBLIC_BASE_URL',
    'R2_ACCOUNT_ID',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_SESSION_TOKEN',
  ]) {
    vi.stubEnv(env, 'configured');
  }
  vi.stubEnv('BATCH_LIMIT', '1');
  vi.stubEnv('RUNNER_TEMP', dir);
  vi.stubEnv('GITHUB_STEP_SUMMARY', join(dir, 'summary.md'));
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
  vi.mocked(createClaudeDrafter).mockImplementation((_, observe) => async () => {
    observe?.(
      claudeStdout(card, {
        result: {
          modelUsage: { main: { webSearchRequests: 2 }, helper: { webSearchRequests: 1 } },
        },
      }),
    );
    return card;
  });
  vi.mocked(fetchSourceText).mockResolvedValue('The single came out with the film.');
  vi.mocked(createClaudeJudge).mockReturnValue(async () => ({
    status: 'grounded',
    model: 'judge',
    reason: 'Supported.',
  }));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function run() {
  await runWorkflow('select');
  await runWorkflow('draft');
  await runWorkflow('publish');
}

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
  const report = await summary();
  expect(report).toContain('Web searches 3');
  expect(report).toContain('judge calls 1');
  expect(report).toContain('Published **1**');
  expect(report).toContain('Completed store writes 4');
  expect(report).not.toContain('A single released with the film.');
});

test('an empty queue spends no calls or writes and reports a normal zero', async () => {
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === DROPS_PATHNAME ? { 'en:artist|track': { attempts: 2, reasons: [] } } : null,
  );
  await run();
  expect(putJson).not.toHaveBeenCalled();
  expect(await summary()).toContain('Drafter calls 0, judge calls 0');
  expect(await summary()).toContain('No cards published');
});

test('no stated cause writes only the retry ledger and leaves missing search counts explicit', async () => {
  vi.mocked(createClaudeDrafter).mockImplementation((_, observe) => async () => {
    observe?.('');
    return { outcome: 'no-stated-cause', model: 'drafter' };
  });
  await run();
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    DROPS_PATHNAME,
    expect.stringContaining('noStatedCauseAt'),
    null,
  );
  expect(await summary()).toContain('incomplete');
  expect(await summary()).toContain('no stated cause 1');
  expect(await summary()).toContain('No cards published');
});

test('all failed drafts stop before publication', async () => {
  vi.mocked(createClaudeDrafter).mockReturnValue(async () => {
    throw new Error('offline');
  });
  await expect(run()).rejects.toThrow('Every draft failed');
  expect(putJson).not.toHaveBeenCalled();
  expect(await summary()).toContain('All drafts failed');
});

test('a newly exhausted key cannot be published from an earlier selection', async () => {
  await runWorkflow('select');
  await runWorkflow('draft');
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === DROPS_PATHNAME ? { 'en:artist|track': { attempts: 2, reasons: [] } } : null,
  );
  await expect(runWorkflow('publish')).rejects.toThrow('worklist');
  expect(putJson).not.toHaveBeenCalled();
});

test('a failed final upload reports only completed writes and never claims publication', async () => {
  vi.mocked(putJson).mockImplementation(async (key) => {
    if (key === COMMENTARY_PATHNAME) throw new Error('offline');
    return key;
  });
  await expect(run()).rejects.toThrow('offline');
  expect(await summary()).toContain('Completed store writes 2');
  expect(await summary()).not.toContain('Published');
});

test('a rejected judgment updates the drop ledger without touching the live cards', async () => {
  vi.mocked(createClaudeJudge).mockReturnValue(async () => ({
    status: 'ungrounded',
    model: 'judge',
    reason: 'Insufficient evidence.',
  }));
  await run();
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    DROPS_PATHNAME,
    expect.stringContaining('grounding'),
    null,
  );
  expect(await summary()).toContain('Gate drops 1');
  expect(await summary()).toContain('No cards published');
});

async function raiseNewTrack() {
  const charts = await fetchPublishedCharts('fixture');
  if (!charts) throw new Error('Missing fixture.');
  const tracks = charts.countries.aa.tracks;
  tracks[0].rank = 2;
  tracks.unshift({ ...tracks[0], rank: 1, name: 'Arrival' });
}

test('an originally selected track remains eligible when another moves ahead of the batch limit', async () => {
  await runWorkflow('select');
  await runWorkflow('draft');
  await raiseNewTrack();
  await runWorkflow('publish');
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
  await runWorkflow('select');
  await runWorkflow('draft');
  await raiseNewTrack();
  await runWorkflow('publish');
  expect(putJson).not.toHaveBeenCalled();
  expect(await summary()).toContain('No cards published');
});

test('a judge outage fails the run without spending gate attempts', async () => {
  vi.mocked(createClaudeJudge).mockReturnValue(async () => ({
    status: 'error',
    reason: 'Judge invocation failed.',
  }));
  await expect(run()).rejects.toThrow(/judge/i);
  expect(putJson).not.toHaveBeenCalled();
  expect(await summary()).toContain('judge failures 1');
  expect(await summary()).toContain('Gate drops 0');
});

test('a failed judge call leaves its key eligible while a valid judgment still publishes', async () => {
  vi.stubEnv('BATCH_LIMIT', '2');
  await raiseNewTrack();
  const judge = vi
    .fn()
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValue({ status: 'grounded', reason: 'Supported.', model: 'judge' });
  vi.mocked(createClaudeJudge).mockReturnValue(judge);
  await run();
  expect(putJson).toHaveBeenCalledWith(DROPS_PATHNAME, '{}', null);
  expect(await summary()).toContain('judge failures 1');
  expect(await summary()).toContain('Published **1**');
});

test('an absent R2 session token stops the store read before any quota is spent', async () => {
  vi.stubEnv('R2_SESSION_TOKEN', '');
  await expect(run()).rejects.toThrow(/session token/);
  expect(getJsonSnapshot).not.toHaveBeenCalled();
  expect(createClaudeDrafter).not.toHaveBeenCalled();
});

test('a judge outage still records independent no-cause results', async () => {
  vi.stubEnv('BATCH_LIMIT', '2');
  await raiseNewTrack();
  const drafter = vi
    .fn()
    .mockResolvedValueOnce({ outcome: 'no-stated-cause', model: 'drafter' })
    .mockResolvedValue(card);
  vi.mocked(createClaudeDrafter).mockReturnValue(drafter);
  vi.mocked(createClaudeJudge).mockReturnValue(async () => ({
    status: 'error',
    reason: 'Unavailable.',
  }));
  await expect(run()).rejects.toThrow(/judge/i);
  expect(putJson).toHaveBeenCalledExactlyOnceWith(
    DROPS_PATHNAME,
    expect.stringContaining('noStatedCauseAt'),
    null,
  );
  expect(await summary()).toContain('Completed store writes 1');
});

test('a local draft preserves a card published during research', async () => {
  const selection = await selectBatch({ limit: 1 });
  const batch = await draftBatch(selection.selected, createClaudeDrafter(), createClaudeJudge());
  vi.mocked(getJson).mockImplementation(async (key) =>
    key === COMMENTARY_PATHNAME ? { concurrent: { lead: 'Other run' } } : null,
  );
  await publishBatch(selection.selected, batch);
  const upload = vi.mocked(putJson).mock.calls.find(([path]) => path === COMMENTARY_PATHNAME);
  expect(upload?.[1]).toContain('Other run');
  expect(upload?.[2]).toBe('current-version');
});

test('a rejected card write preserves the models recorded by a concurrent publisher', async () => {
  await runWorkflow('select');
  await runWorkflow('draft');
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
  await expect(runWorkflow('publish')).rejects.toThrow('precondition failed');
  expect(ledger[key]).toEqual(winner);
});
