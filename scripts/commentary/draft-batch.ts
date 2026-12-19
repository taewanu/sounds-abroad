import { assertObjectStoreEnv } from '../lib/object-store';
import { draftBatch, publishBatch, selectBatch } from './batch';
import { createClaudeDrafter } from './draft';
import { createClaudeJudge } from './ground';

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
const batch = await draftBatch(selection.selected, createClaudeDrafter(), createClaudeJudge());
await publishBatch(selection.selected, batch);
