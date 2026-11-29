import { gradeGrounding, type RawGroundingJudgment } from '../../src/lib/grounding';
import { createClaudeJudge, JUDGE_MODEL } from './ground';
import {
  judgeEvalResult,
  loadJudgeEvalSet,
  summarizeJudgeEval,
  type JudgeEvalResult,
} from './judge-eval-set';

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
  const result = judgeEvalResult(c, raw, verdict);
  results.push(result);
  const mark =
    result.got === 'error' ? 'ERROR   ' : result.got === c.expected ? 'agree   ' : 'DISAGREE';
  console.log(`  ${mark} ${c.id} (${raw.status})`);
}

const summary = summarizeJudgeEval(results);
console.log(
  `\nAgreement: ${summary.agreed}/${summary.total}, judge errors: ${summary.errors.length}`,
);
console.log(`Answered by: ${summary.models.join(', ') || 'no model recorded'}`);
for (const d of summary.disagreements) {
  console.log(`\n${d.id}: expected ${d.expected}, judge said ${d.status}`);
  console.log(`  ${d.reason}`);
}
for (const e of summary.errors) {
  console.log(`\n${e.id}: the judge gave no answer (${e.status})`);
  console.log(`  ${e.reason}`);
}
process.exitCode = summary.disagreements.length + summary.errors.length > 0 ? 1 : 0;
