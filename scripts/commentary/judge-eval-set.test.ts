import { expect, test } from 'vitest';

import {
  judgeEvalResult,
  loadJudgeEvalSet,
  summarizeJudgeEval,
  type JudgeEvalResult,
} from './judge-eval-set';

test('the judge eval set parses, with unique ids and both verdicts represented', () => {
  const cases = loadJudgeEvalSet();

  expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  expect(cases.some((c) => c.expected === 'grounded')).toBe(true);
  expect(cases.some((c) => c.expected === 'not-grounded')).toBe(true);
});

test('the judge eval exercises both outcomes for dated movement claims', () => {
  const cases = loadJudgeEvalSet().filter((c) => c.movement);
  expect(cases.some((c) => c.expected === 'grounded')).toBe(true);
  expect(cases.some((c) => c.expected === 'not-grounded')).toBe(true);
});

function result(overrides: Partial<JudgeEvalResult>): JudgeEvalResult {
  return {
    id: 'case',
    expected: 'grounded',
    got: 'grounded',
    status: 'grounded',
    reason: 'r',
    ...overrides,
  };
}

test('summarizeJudgeEval counts agreement, lists each disagreement, and unions the answering models', () => {
  const miss = result({ id: 'miss', got: 'not-grounded', model: 'b' });

  const summary = summarizeJudgeEval([
    result({ model: 'a' }),
    result({ model: 'b' }),
    result({}),
    miss,
  ]);

  expect(summary).toEqual({
    agreed: 3,
    total: 4,
    disagreements: [miss],
    errors: [],
    models: ['a', 'b'],
  });
});

test('a failed judge call on a not-grounded case is an error, not an agreement', () => {
  const [notGrounded] = loadJudgeEvalSet().filter((c) => c.expected === 'not-grounded');
  const failed = judgeEvalResult(
    notGrounded,
    { status: 'error', reason: 'stream cut off' },
    { grounded: false, reason: 'stream cut off' },
  );

  const summary = summarizeJudgeEval([failed]);

  expect(failed.got).toBe('error');
  expect(summary).toMatchObject({ agreed: 0, disagreements: [], errors: [failed] });
});
