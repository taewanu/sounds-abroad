import { z } from 'zod';

import { CommentarySchema } from '../../src/lib/chart-schema';
import {
  JudgeAnswerSchema,
  type GroundingVerdict,
  type RawGroundingJudgment,
} from '../../src/lib/grounding';
import cases from './__fixtures__/judge-eval.json';

/**
 * The judge's fixed test set: cards with the source text the judge reads and
 * the verdict a careful reader reaches under the STATES threshold. `live` cases
 * come from the live store, with each source cut to the passages the claims
 * rest on; `synthetic` cases use invented artists and pages, to cover judgments
 * no live card exercises. `pnpm commentary:judge-eval` runs the real judge over
 * it (docs/commentary-playbook.md).
 */

const JudgeEvalCaseSchema = z.strictObject({
  id: z.string().min(1),
  origin: z.enum(['live', 'synthetic']),
  expected: z.enum(['grounded', 'not-grounded']),
  /** Why the expected verdict holds, so a disagreement can be read against it. */
  note: z.string().min(1),
  claims: z.strictObject(CommentarySchema.pick({ lead: true, detail: true, tag: true }).shape),
  movement: z
    .strictObject({
      trackKey: z.string().min(1),
      generatedAt: CommentarySchema.shape.generatedAt,
    })
    .optional(),
  sourceText: z.string().min(1),
});

export type JudgeEvalCase = z.infer<typeof JudgeEvalCaseSchema>;

export function loadJudgeEvalSet(): JudgeEvalCase[] {
  return z.array(JudgeEvalCaseSchema).parse(cases);
}

export interface JudgeEvalResult {
  id: string;
  scope: 'baseline' | 'movement';
  expected: JudgeEvalCase['expected'];
  /** `error` when the judge gave none of its three answers, so the case measured nothing. */
  got: JudgeEvalCase['expected'] | 'error';
  status: string;
  reason: string;
  /** The model that gave the judgment; absent when the call named none. */
  model?: string;
}

export function judgeEvalResult(
  c: JudgeEvalCase,
  raw: RawGroundingJudgment,
  verdict: GroundingVerdict,
): JudgeEvalResult {
  const answered = JudgeAnswerSchema.shape.status.safeParse(raw.status).success;
  return {
    id: c.id,
    scope: c.movement ? 'movement' : 'baseline',
    expected: c.expected,
    got: !answered ? 'error' : verdict.grounded ? 'grounded' : 'not-grounded',
    status: raw.status,
    reason: verdict.reason,
    model: raw.model,
  };
}

export interface JudgeEvalSummary {
  agreed: number;
  total: number;
  disagreements: JudgeEvalResult[];
  /** Cases the judge failed to answer, counted apart so a failure never reads as agreement. */
  errors: JudgeEvalResult[];
  /** Every model that gave a judgment, so a report says which model it measured. */
  models: string[];
}

export function summarizeJudgeEval(
  judgments: readonly JudgeEvalResult[],
  scope?: JudgeEvalResult['scope'],
): JudgeEvalSummary {
  const results = scope ? judgments.filter((r) => r.scope === scope) : judgments;
  const errors = results.filter((r) => r.got === 'error');
  const disagreements = results.filter((r) => r.got !== 'error' && r.got !== r.expected);
  return {
    agreed: results.length - errors.length - disagreements.length,
    total: results.length,
    disagreements,
    errors,
    models: [...new Set(results.flatMap((r) => (r.model ? [r.model] : [])))].sort(),
  };
}
