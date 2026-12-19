import { assertObjectStoreEnv } from '../lib/object-store';
import { draftBatch, publishBatch, selectBatch } from './batch';
import { createClaudeDrafter } from './draft';
import { createClaudeJudge } from './ground';

assertObjectStoreEnv('Run via: pnpm commentary:draft.');

function flagValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

// Bound the batch: each item costs a drafter call and, if it drafts, a grounding
// call. Default small so a run is observable and cheap; raise it deliberately.
const limit = Number(flagValue('--limit') ?? 5);
if (!Number.isInteger(limit) || limit < 1) {
  throw new Error(`--limit must be a positive integer, got ${limit}.`);
}
// Optional case-insensitive filter on artist/title/key, to target specific
// tracks (e.g. a well-documented song for a first live run).
const grep = flagValue('--grep')?.toLowerCase();

const selection = await selectBatch({ limit, grep });
const batch = await draftBatch(selection.selected, createClaudeDrafter(), createClaudeJudge());
await publishBatch(selection.selected, batch);
