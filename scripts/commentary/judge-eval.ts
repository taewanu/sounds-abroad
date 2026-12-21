import { gradeGrounding, type RawGroundingJudgment } from '../../src/lib/grounding';
import { MODEL } from './codex';
import { judgeWithCodex } from './ground';
import {
  judgeEvalResult,
  loadJudgeEvalSet,
  summarizeJudgeEval,
  type JudgeEvalResult,
} from './judge-eval-set';

const cases = loadJudgeEvalSet();
console.log(`Judging ${cases.length} case(s) with --model ${MODEL}...`);

const results: JudgeEvalResult[] = [];
for (const c of cases) {
  let raw: RawGroundingJudgment = { status: 'missing' };
  const verdict = await gradeGrounding(
    c.claims,
    c.sourceText,
    async (prompt) => {
      raw = await judgeWithCodex(prompt);
      return raw;
    },
    c.movement,
  );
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
for (const scope of ['baseline', 'movement'] as const) {
  const { agreed, total, errors } = summarizeJudgeEval(results, scope);
  console.log(`  ${scope}: ${agreed}/${total}, judge errors: ${errors.length}`);
}
console.log(`Model record: ${summary.models.join(', ') || 'no model recorded'}`);
for (const d of summary.disagreements) {
  console.log(`\n${d.id}: expected ${d.expected}, judge said ${d.status}`);
  console.log(`  ${d.reason}`);
}
for (const e of summary.errors) {
  console.log(`\n${e.id}: the judge gave no answer (${e.status})`);
  console.log(`  ${e.reason}`);
}
process.exitCode = summary.disagreements.length + summary.errors.length > 0 ? 1 : 0;
