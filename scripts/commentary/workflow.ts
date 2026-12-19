import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { assertObjectStoreEnv } from '../lib/object-store';
import { BatchSchema, draftBatch, publishBatch, selectBatch } from './batch';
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

  const readSelection = async () =>
    JSON.parse(await readFile(selectionFile, 'utf8')) as WorklistItem[];

  if (stage === 'draft') {
    const selected = await readSelection();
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
    const batch = await draftBatch(selected, drafter, createClaudeJudge());
    const cards = Object.keys(batch.published).length;
    const noCause = batch.noStatedCauseKeys.length;
    const drops = batch.dropped.length;
    const failed = selected.length - cards - noCause - drops - batch.judgeFailures;
    await report(
      `Drafter calls ${selected.length}, judge calls ${batch.judgeCalls}, judge failures ${batch.judgeFailures}`,
    );
    await report(
      `Web searches ${searches}${missing ? ` (incomplete, missing ${missing} call reports)` : ''}`,
    );
    await report(`Gate drops ${drops}, no stated cause ${noCause}, failed drafts ${failed}`);
    if (batch.judgeFailures && cards + noCause + drops === 0) {
      await report('All judge calls failed. No store writes.');
      throw new Error('Judge unavailable.');
    }
    if (failed > 0 && failed === selected.length) {
      await report('All drafts failed. No store writes.');
      throw new Error('Every draft failed.');
    }
    await writeFile(batchFile, JSON.stringify(batch));
  } else if (stage === 'select' || stage === 'publish') {
    assertObjectStoreEnv('Check the commentary session secrets.');
    if (!process.env.R2_SESSION_TOKEN) throw new Error('Missing R2 session token.');
    if (stage === 'select') {
      const selection = await selectBatch({ limit });
      await writeFile(selectionFile, JSON.stringify(selection.selected));
      await report(
        `Selected ${selection.selected.length} tracks (limit ${limit}), movement triggers ${selection.movement ? 'on' : 'off'}`,
      );
    } else {
      const original = await readSelection();
      const keys = new Set(original.map((item) => item.key));
      if (!keys.size) {
        await report('No cards published. Plan quota per card is undefined.');
        await report('Completed store writes 0');
        return;
      }
      if (keys.size > limit) throw new Error('Stored selection exceeds the batch limit.');
      // Recheck the original keys against the full queue, even if new tracks now rank ahead.
      const selection = await selectBatch({ keys });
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
