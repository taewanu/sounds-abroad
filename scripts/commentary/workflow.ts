import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { BatchSchema, draftBatch, publishBatch, selectBatch } from './batch';
import { configureStore } from './credentials';
import { createClaudeDrafter } from './draft';
import { createClaudeJudge } from './ground';
import { searchRequests } from './search-requests';
import type { WorklistItem } from './worklist';

export async function runWorkflow(stage: string) {
  const { RUNNER_TEMP, GITHUB_STEP_SUMMARY, BATCH_LIMIT } = process.env;
  const limit = Number(BATCH_LIMIT);
  if (!RUNNER_TEMP || !GITHUB_STEP_SUMMARY || !Number.isInteger(limit) || limit < 1 || limit > 5) {
    throw new Error('Expected an Actions runner and a batch limit of 1 to 5.');
  }

  const selectionFile = join(RUNNER_TEMP, 'selection.json');
  const batchFile = join(RUNNER_TEMP, 'batch.json');
  const report = (line: string) => appendFile(GITHUB_STEP_SUMMARY, `- ${line}\n`);

  if (stage === 'draft') {
    const selected = JSON.parse(await readFile(selectionFile, 'utf8')) as WorklistItem[];
    if (!process.env.CLAUDE_CODE_OAUTH_TOKEN || selected.length > limit) {
      throw new Error('Check the plan token and batch limit before drafting.');
    }
    let searches = 0;
    let missing = 0;
    const drafter = createClaudeDrafter(undefined, (stdout) => {
      const count = searchRequests(stdout);
      if (count === null) missing++;
      else searches += count;
    });
    const judge = createClaudeJudge();
    let judgments = 0;
    const batch = await draftBatch(selected, drafter, (prompt) => {
      judgments++;
      return judge(prompt);
    });
    const cards = Object.keys(batch.published).length;
    const noCause = batch.noStatedCauseKeys.length;
    const drops = batch.dropped.length;
    const failed = selected.length - cards - noCause - drops;
    await report(`Drafter calls ${selected.length}, judge calls ${judgments}`);
    await report(
      `Web searches ${searches}${missing ? ` (incomplete, missing ${missing} call reports)` : ''}`,
    );
    await report(`Gate drops ${drops}, no stated cause ${noCause}, failed drafts ${failed}`);
    if (failed > 0 && failed === selected.length) {
      await report('All drafts failed. No store writes.');
      throw new Error('Every draft failed.');
    }
    await writeFile(batchFile, JSON.stringify(batch));
  } else if (stage === 'select' || stage === 'publish') {
    await configureStore(stage);
    // A local publish during research may have changed the merge base and eligible keys.
    const selection = await selectBatch(limit);
    if (stage === 'select') {
      await writeFile(selectionFile, JSON.stringify(selection.selected));
      await report(
        `Selected ${selection.selected.length} tracks (limit ${limit}), movement triggers ${selection.movement ? 'on' : 'off'}`,
      );
    } else {
      const batch = BatchSchema.parse(JSON.parse(await readFile(batchFile, 'utf8')));
      let writes = 0;
      try {
        await publishBatch(selection, batch, () => {
          writes++;
        });
        const count = Object.keys(batch.published).length;
        await report(
          count
            ? `Published **${count}** cards. Divide the plan usage change in percentage points by ${count} for quota per card.`
            : 'No cards published. Plan quota per card is undefined.',
        );
      } finally {
        await report(`Completed store writes ${writes}`);
      }
    }
  } else {
    throw new Error('Unknown commentary stage.');
  }
}

if (import.meta.main) await runWorkflow(process.argv[2]);
