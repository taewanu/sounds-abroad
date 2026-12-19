import { assertObjectStoreEnv } from '../lib/object-store';
import { draftBatch, publishBatch, selectBatch } from './batch';
import { draftWithCodex } from './draft';
import { judgeWithCodex } from './ground';

assertObjectStoreEnv('Run via: pnpm commentary:draft.');

function flagValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const limit = Number(flagValue('--limit') ?? 5);
if (!Number.isInteger(limit) || limit < 1) {
  throw new Error(`--limit must be a positive integer, got ${limit}.`);
}
const grep = flagValue('--grep')?.toLowerCase();

const selection = await selectBatch({ limit, grep });
const batch = await draftBatch(selection.selected, draftWithCodex, judgeWithCodex);
let writes = 0;
try {
  await publishBatch(selection.selected, batch, () => writes++);
} finally {
  console.log(
    `Judge calls: ${batch.judgeCalls}. Judge failures: ${batch.judgeFailures}. Completed writes: ${writes}.`,
  );
}
