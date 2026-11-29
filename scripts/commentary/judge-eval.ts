import { gradeGrounding, type RawGroundingJudgment } from '../../src/lib/grounding';
import { createClaudeJudge, JUDGE_MODEL } from './ground';
import { loadJudgeEvalSet, summarizeJudgeEval, type JudgeEvalResult } from './judge-eval-set';

// Runs the real grounding judge over the fixed test set and reports how often
// it agrees with the expected verdicts. Spends one judge call per case on the
// Claude plan, so it stays out of CI and `pnpm verify`; run it whenever the
// recorded judge model changes (docs/commentary-playbook.md).

const cases = loadJudgeEvalSet();
const judge = createClaudeJudge();
console.log(`Judging ${cases.length} case(s) with --model ${JUDGE_MODEL}...`);

const results: JudgeEvalResult[] = [];
for (const c of cases) {
  let raw: RawGroundingJudgment = { status: 'missing' };
  const verdict = await gradeGrounding(c.claims, c.sourceText, async (prompt) => {
    raw = await judge(prompt);
    return raw;
  });
  const result: JudgeEvalResult = {
    id: c.id,
    expected: c.expected,
    got: verdict.grounded ? 'grounded' : 'not-grounded',
    status: raw.status,
    reason: verdict.reason,
    model: raw.model,
  };
  results.push(result);
  console.log(`  ${result.got === c.expected ? 'agree   ' : 'DISAGREE'} ${c.id} (${raw.status})`);
}

const summary = summarizeJudgeEval(results);
console.log(`\nAgreement: ${summary.agreed}/${summary.total}`);
console.log(`Answered by: ${summary.models.join(', ') || 'no model recorded'}`);
for (const d of summary.disagreements) {
  console.log(`\n${d.id}: expected ${d.expected}, judge said ${d.status}`);
  console.log(`  ${d.reason}`);
}
process.exitCode = summary.disagreements.length > 0 ? 1 : 0;
