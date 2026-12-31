import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';

import { copyObject, getJsonSnapshot, putJson } from '../lib/object-store';
import { groundEntry } from './ground';
import { PUBLISHES_PATHNAME, PublishesStoreSchema } from './publishes';
import { repairWithCodex } from './repair';
import { COMMENTARY_PATHNAME } from './upload-commentary';

vi.mock('../lib/object-store');
vi.mock('./ground');
vi.mock('./repair', async (original) => ({
  ...(await original<typeof import('./repair')>()),
  repairWithCodex: vi.fn(),
}));
vi.mock('./withdrawn.json', () => ({
  default: { 'en:artist|withdrawn': ['2026-12-21T00:00:00Z'] },
}));
vi.mock('./publisher-lock', () => ({ lockPublisher: () => ({ [Symbol.dispose]() {} }) }));

const now = new Date('2026-12-22T00:00:00Z');
const card = {
  lead: 'A film release drew listeners to the single.',
  tag: 'Film release',
  claim: 'why-charting',
  generatedAt: now.toISOString(),
  sources: ['https://www.billboard.com/a', 'https://pitchfork.com/b'],
};
const expired = { ...card, generatedAt: '2026-12-08T00:00:00Z' };
const active = { ...card, lead: 'An existing explanation.', publishId: 'prior' };
const dir = mkdtempSync(join(tmpdir(), 'fill-'));
const file = join(dir, 'cards.json');

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.stubGlobal('process', { ...process, argv: ['node', 'publish', '--fill', file] });
  vi.mocked(getJsonSnapshot).mockImplementation(async (path) => ({
    value:
      path === COMMENTARY_PATHNAME
        ? {
            'en:artist|kept': active,
            'en:artist|expired': expired,
            'en:artist|unknown': { legacy: true },
          }
        : {},
    etag: 'version',
  }));
  vi.mocked(groundEntry).mockResolvedValue({ grounded: true, reason: 'Supported.' });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  rmSync(file, { force: true });
});

test('fill checks only missing or inactive keys and preserves current and unrecognized records', async () => {
  writeFileSync(
    file,
    JSON.stringify({
      'en:artist|kept': card,
      'en:artist|unknown': card,
      'en:artist|expired': card,
      'en:artist|added': card,
      constructor: card,
    }),
  );
  await import('./publish');
  expect(groundEntry).toHaveBeenCalledTimes(2);
  expect(copyObject).toHaveBeenCalledOnce();
  const [[ledgerPath, ledger], [storePath, store, version]] = vi.mocked(putJson).mock.calls;
  expect(ledgerPath).toBe(PUBLISHES_PATHNAME);
  expect(Object.keys(PublishesStoreSchema.parse(JSON.parse(ledger)))).toHaveLength(2);
  expect([storePath, version]).toEqual([COMMENTARY_PATHNAME, 'version']);
  expect(JSON.parse(store)).toMatchObject({
    'en:artist|kept': active,
    'en:artist|unknown': { legacy: true },
    'en:artist|expired': card,
    'en:artist|added': card,
  });
});

test('fill skips active keys, expired, withdrawn and future revisions without writes', async () => {
  writeFileSync(
    file,
    JSON.stringify({
      'en:artist|kept': card,
      'en:artist|stale': expired,
      'en:artist|withdrawn': { ...card, generatedAt: '2026-12-21T00:00:00Z' },
      'en:artist|future': { ...card, generatedAt: '2026-12-23T00:00:00Z' },
    }),
  );
  await import('./publish');
  expect(groundEntry).not.toHaveBeenCalled();
  expect(copyObject).not.toHaveBeenCalled();
  expect(putJson).not.toHaveBeenCalled();
});

test('fill cannot be combined with replacement', async () => {
  process.argv.push('--replace');
  await expect(import('./publish')).rejects.toThrow('Usage');
  expect(getJsonSnapshot).not.toHaveBeenCalled();
});

test('a card that expires during verification never reaches the ledger or store', async () => {
  writeFileSync(file, JSON.stringify({ 'en:artist|added': card }));
  vi.mocked(groundEntry).mockImplementationOnce(async () => {
    vi.setSystemTime(new Date('2027-01-05T00:00:00Z'));
    return { grounded: true, reason: 'Supported.' };
  });
  await import('./publish');
  expect(groundEntry).toHaveBeenCalledOnce();
  expect(copyObject).not.toHaveBeenCalled();
  expect(putJson).not.toHaveBeenCalled();
});

test('an explicit correction can still replace an active card', async () => {
  process.argv = ['node', 'publish', file];
  writeFileSync(file, JSON.stringify({ 'en:artist|kept': card }));
  await import('./publish');
  const [, [, store]] = vi.mocked(putJson).mock.calls;
  expect(JSON.parse(store)).toMatchObject({ 'en:artist|kept': card });
});

test('manual fills can publish a narrowed card only after a fresh grounded judgment', async () => {
  const original = { ...card, detail: 'The film premiered worldwide.' };
  writeFileSync(file, JSON.stringify({ 'en:artist|added': original }));
  const rejudge = vi
    .fn()
    .mockResolvedValue({ grounded: true, reason: 'Supported.', model: 'second judge' });
  vi.mocked(groundEntry).mockResolvedValueOnce({
    grounded: false,
    reason: 'The audience is not stated.',
    substantiveRejection: true,
    rejection: { sourceText: 'The film drew listeners to the single.', rejudge },
  });
  vi.mocked(repairWithCodex).mockResolvedValue({
    revision: { lead: card.lead, tag: card.tag, detail: null },
  });
  await import('./publish');
  expect(rejudge).toHaveBeenCalledExactlyOnceWith({ ...card, detail: undefined });
  const [, [, store]] = vi.mocked(putJson).mock.calls;
  expect(JSON.parse(store)).toMatchObject({ 'en:artist|added': card });
  expect(JSON.parse(store)).not.toHaveProperty(['en:artist|added', 'detail']);
});

test.each([[], ['--replace']])(
  'intentional corrections and replacements are never rewritten (%j)',
  async (...args) => {
    process.argv = ['node', 'publish', ...args.flat(), file];
    writeFileSync(file, JSON.stringify({ 'en:artist|kept': card }));
    const rejudge = vi.fn();
    vi.mocked(groundEntry).mockResolvedValueOnce({
      grounded: false,
      reason: 'Unsupported.',
      substantiveRejection: true,
      rejection: { sourceText: 'Source.', rejudge },
    });
    await expect(import('./publish')).rejects.toThrow('No entries cleared');
    expect(repairWithCodex).not.toHaveBeenCalled();
    expect(rejudge).not.toHaveBeenCalled();
    expect(putJson).not.toHaveBeenCalled();
  },
);
