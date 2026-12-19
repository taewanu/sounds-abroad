import { assert, expect, test } from 'vitest';

import type { DraftClient } from '../../src/lib/drafting';
import { draftEntry, toDraftInput } from './draft';
import type { WorklistItem } from './worklist';

function item(overrides: Partial<WorklistItem> = {}): WorklistItem {
  return {
    key: 'en:artist|song',
    artist: 'Artist',
    name: 'Song',
    bestRank: 3,
    reason: 'new-entry',
    confidence: 'ok',
    isGem: false,
    countries: [
      { cc: 'us', rank: 3 },
      { cc: 'ca', rank: 5 },
    ],
    ...overrides,
  };
}

const TS = '2026-06-19T00:00:00.000Z';

const validDrafter: DraftClient = async () => ({
  outcome: 'card',
  lead: 'A clean blurb about the song.',
  tag: 'soundtrack placement',
  sources: ['https://www.billboard.com/a', 'https://pitchfork.com/b'],
});

test('toDraftInput maps chart positions to cc#rank tokens', () => {
  expect(toDraftInput(item()).chartedIn).toEqual(['us#3', 'ca#5']);
});

test('toDraftInput passes the artist and title through unchanged', () => {
  const input = toDraftInput(item({ artist: 'aespa', name: 'LEMONADE' }));

  expect(input.artist).toBe('aespa');
  expect(input.name).toBe('LEMONADE');
});

test('draftEntry stamps the supplied timestamp on a valid draft', async () => {
  const result = await draftEntry(item(), TS, validDrafter);

  assert(result?.kind === 'card');
  expect(result.entry.generatedAt).toBe(TS);
});

test('draftEntry reports a draft with no stated cause as its own outcome, not a failure', async () => {
  const drafter: DraftClient = async () => ({ outcome: 'no-stated-cause' });

  expect(await draftEntry(item(), TS, drafter)).toEqual({ kind: 'no-stated-cause' });
});

test('draftEntry returns null when the drafter throws', async () => {
  const drafter: DraftClient = async () => {
    throw new Error('subprocess down');
  };

  expect(await draftEntry(item(), TS, drafter)).toBeNull();
});

test('draftEntry returns null when the draft fails the schema', async () => {
  const badDrafter: DraftClient = async () => ({
    outcome: 'card',
    lead: '',
    tag: 'x',
    sources: [],
  });

  expect(await draftEntry(item(), TS, badDrafter)).toBeNull();
});
