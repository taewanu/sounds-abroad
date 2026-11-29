import { expect, test } from 'vitest';

import {
  PUBLISHES_PATHNAME,
  readPublishes,
  recordPublishes,
  type PublishesStore,
} from './publishes';

const AT = '2026-11-28T00:00:00.000Z';

test('recordPublishes records each published key with its models and time', () => {
  const by = { drafter: 'claude-opus-5-5', judge: 'claude-opus-5-5' };

  const next = recordPublishes({}, ['en:a|x'], { 'en:a|x': by }, AT);

  expect(next).toEqual({ 'en:a|x': { ...by, publishedAt: AT } });
});

test('recordPublishes replaces a republished key and keeps the others', () => {
  const prior: PublishesStore = {
    'en:a|x': { judge: 'old-model', publishedAt: 'old' },
    'en:b|y': { judge: 'old-model', publishedAt: 'old' },
  };

  const next = recordPublishes(prior, ['en:a|x'], {}, AT);

  expect(next).toEqual({ 'en:a|x': { publishedAt: AT }, 'en:b|y': prior['en:b|y'] });
});

test('readPublishes reads the ledger from its key', async () => {
  const ledger = { 'en:a|x': { judge: 'claude-opus-5-5', publishedAt: AT } };
  const seen: string[] = [];

  const result = await readPublishes(async (key) => {
    seen.push(key);
    return ledger;
  });

  expect(seen).toEqual([PUBLISHES_PATHNAME]);
  expect(result).toEqual(ledger);
});

test('readPublishes reads a ledger never written as empty', async () => {
  const result = await readPublishes(async () => null);

  expect(result).toEqual({});
});

test('readPublishes throws on a bad payload rather than rewriting from an empty base', async () => {
  await expect(readPublishes(async () => ({ 'en:a|x': {} }))).rejects.toThrow(/schema validation/);
});
