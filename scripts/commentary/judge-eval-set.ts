import { z } from 'zod';

import { CommentarySchema } from '../../src/lib/chart-schema';
import cases from './__fixtures__/judge-eval.json';

/**
 * The judge's fixed test set: cards with the source text the judge reads and
 * the verdict a careful reader reaches under the STATES threshold. `live` cases
 * come from the live store, with each source cut to the passages the claims
 * rest on; `synthetic` cases use invented artists and pages, to cover judgments
 * no live card exercises. `pnpm commentary:judge-eval` runs the real judge over
 * it (docs/commentary-playbook.md).
 */

const JudgeEvalCaseSchema = z
  .object({
    id: z.string().min(1),
    origin: z.enum(['live', 'synthetic']),
    expected: z.enum(['grounded', 'not-grounded']),
    /** Why the expected verdict holds, so a disagreement can be read against it. */
    note: z.string().min(1),
    claims: CommentarySchema.pick({ lead: true, detail: true, tag: true }).strict(),
    sourceText: z.string().min(1),
  })
  .strict();

export type JudgeEvalCase = z.infer<typeof JudgeEvalCaseSchema>;

export function loadJudgeEvalSet(): JudgeEvalCase[] {
  return z.array(JudgeEvalCaseSchema).parse(cases);
}

export interface JudgeEvalResult {
  id: string;
  expected: JudgeEvalCase['expected'];
  got: JudgeEvalCase['expected'];
  status: string;
  reason: string;
  /** The model that gave the judgment; absent when the call named none. */
  model?: string;
}

export interface JudgeEvalSummary {
  agreed: number;
  total: number;
  disagreements: JudgeEvalResult[];
  /** Every model that gave a judgment, so a report says which model it measured. */
  models: string[];
}

export function summarizeJudgeEval(results: readonly JudgeEvalResult[]): JudgeEvalSummary {
  const disagreements = results.filter((r) => r.got !== r.expected);
  return {
    agreed: results.length - disagreements.length,
    total: results.length,
    disagreements,
    models: [...new Set(results.flatMap((r) => (r.model ? [r.model] : [])))].sort(),
  };
}
