import { expect, test } from 'vitest';

import type { CommentaryStore } from '../../src/lib/commentary-store';
import { salvageCommentaryStore } from './fetch-commentary';
import { PUBLISHES_PATHNAME, preparePublication, readPublishes } from './publishes';

const AT = '2026-11-28T00:00:00.000Z';

const key = 'en:a|x';
const published: CommentaryStore = {
  [key]: {
    lead: 'A new release.',
    tag: 'single',
    claim: 'why-charting',
    sources: ['https://example.com/a'],
    generatedAt: AT,
  },
};

test('the crawl strips the publication ID while keeping the card', () => {
  const { cards } = preparePublication({}, published, {}, AT);

  expect(cards[key].publishId).toEqual(expect.any(String));
  expect(salvageCommentaryStore(cards).store).toEqual(published);
});

test('concurrent attempts with identical cards and timestamps keep distinct model records', () => {
  const models = { drafter: 'drafter', judge: 'judge' };
  const first = preparePublication({}, published, { [key]: models }, AT);
  const retry = preparePublication(first.ledger, published, {}, AT);

  expect(retry.cards[key].publishId).not.toBe(first.cards[key].publishId);
  expect(retry.ledger).toEqual({
    [`${first.cards[key].publishId}:${key}`]: { ...models, publishedAt: AT },
    [`${retry.cards[key].publishId}:${key}`]: { publishedAt: AT },
  });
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
