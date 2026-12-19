import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { CLAUDE_ISOLATION_ARGS, CLAUDE_OUTPUT_ARGS } from '../../src/lib/claude-output';
import {
  draftBlurb,
  parseDraftEnvelope,
  RAW_DRAFT_JSON_SCHEMA,
  type DraftClient,
  type DraftInput,
  type DraftResult,
} from '../../src/lib/drafting';
import type { WorklistItem, WorklistReason } from './worklist';

/**
 * The drafting shell: the subprocess half of auto-drafting, whose pure prompt
 * and validation logic live in `src/lib/drafting.ts`. It maps a worklist item to
 * the prompt facts, runs `claude -p` with web search to research and draft, and
 * routes the result through the seam. Kept out of unit tests on purpose: it
 * spends the subscription and reaches the network; the tested seam and the
 * `toDraftInput` mapping below hold the decision logic.
 */

const execFileAsync = promisify(execFile);

/**
 * The model alias the drafter asks for. An alias, not a pinned id, so drafting
 * follows the current Opus; the batch records the model that drafted in the
 * drop and publish ledgers (ADR-0026).
 */
export const DRAFTER_MODEL = 'opus';

/**
 * Names why the drafter subprocess failed, in one line.
 *
 * Node reports a timeout and a non-zero exit with the same "Command failed"
 * text, and appends the whole command, which for this call is the entire prompt.
 * The cause is on the error object rather than in its message, so a batch log
 * shows the prompt back and not what went wrong. This reads the cause and
 * leaves the prompt out.
 */
export function describeSubprocessFailure(error: unknown, timeoutMs: number): string {
  const e = error as {
    killed?: boolean;
    signal?: unknown;
    code?: unknown;
    stderr?: unknown;
  };
  const stderr = typeof e.stderr === 'string' ? e.stderr.trim().split('\n').at(-1) : '';
  const tail = stderr ? `: ${stderr}` : '';
  // Killed says a signal ended it, not which one sent it. The budget's own kill
  // is SIGTERM, and so is an operator or a supervisor stopping the batch, so a
  // signal that is not SIGTERM cannot have been the budget and is named as
  // itself rather than blamed on a timeout that did not happen.
  if (e.killed) {
    const signal = typeof e.signal === 'string' ? e.signal : null;
    return signal && signal !== 'SIGTERM'
      ? `drafter killed by ${signal}${tail}`
      : `drafter timed out after ${timeoutMs / 1000}s${tail}`;
  }
  // Node puts the whole command in the message, so only a shape that carries the
  // cause elsewhere may fall through to it. A numeric code is the exit-status
  // shape, whose message is the prompt; a string code is a startup or stream
  // failure, whose message is short and names itself.
  if (typeof e.code === 'number') {
    return `drafter exited ${e.code}${tail}`;
  }
  return `drafter failed${tail || `: ${String(error)}`}`;
}

/**
 * A DraftClient backed by the local Claude Code binary. Unlike the grounding
 * judge, the drafter must research before writing, so it keeps the web tools:
 * `--tools` makes only WebSearch and WebFetch available, and `--allowedTools`
 * permits them; both are needed, since in non-interactive mode an available
 * but un-permitted tool is auto-denied and the model drafts blind. The narrow
 * surface (no Bash/Edit) keeps it scoped rather than `--dangerously-skip-
 * permissions`. `--setting-sources ""` still strips project settings to a clean
 * turn; `--json-schema` forces the draft into `.structured_output`. `claude -p`
 * is the only sanctioned way to spend the Max subscription programmatically (the
 * raw API rejects subscription OAuth), behind this seam so an SDK key can
 * replace it in one place later.
 *
 * Throws on any non-zero exit or timeout, and on any output `parseDraftEnvelope`
 * rejects, so the caller fails closed to no card rather than drafting against
 * nothing.
 */
export function createClaudeDrafter(
  timeoutMs = 180_000,
  observe?: (stdout: string) => void,
): DraftClient {
  return async (prompt) => {
    let stdout: string;
    try {
      ({ stdout } = await execFileAsync(
        'claude',
        [
          '-p',
          prompt,
          ...CLAUDE_OUTPUT_ARGS,
          '--json-schema',
          RAW_DRAFT_JSON_SCHEMA,
          '--model',
          DRAFTER_MODEL,
          '--tools',
          'WebSearch,WebFetch',
          '--allowedTools',
          'WebSearch,WebFetch',
          ...CLAUDE_ISOLATION_ARGS,
        ],
        { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
      ));
    } catch (error) {
      observe?.(
        error instanceof Error && 'stdout' in error && typeof error.stdout === 'string'
          ? error.stdout
          : '',
      );
      throw new Error(describeSubprocessFailure(error, timeoutMs), { cause: error });
    }
    observe?.(stdout);
    return parseDraftEnvelope(stdout);
  };
}

/**
 * Plain-words context for each worklist reason, steering what the model
 * researches. The phrasing is the only signal the drafter gets for WHY a track
 * is worth a blurb, so it should read as a human would describe the chart move,
 * not echo the enum.
 */
const SIGNIFICANCE: Record<WorklistReason, (bestRank: number) => string> = {
  'new-entry': (r) => `a new chart entry, peaking at #${r}`,
  'rank-jump': (r) => `a sharp climb up the chart, now peaking at #${r}`,
  'top-debut': (r) => `a strong move into the upper chart, peaking at #${r}`,
  'local-gem': (r) =>
    `a track distinctly local to where it charts, holding at #${r} there while barely charting anywhere else`,
  'top-chart': (r) => `a track holding the upper chart, peaking at #${r}`,
  'no-cause-retry': (r) =>
    `a track still charting, peaking at #${r}, that no source explained when it was last researched`,
};

/**
 * Map a worklist item to the facts the draft prompt is built from: the chart
 * positions as `cc#rank` tokens and the significance as plain words. Pure, so
 * the mapping is tested without the subprocess.
 */
export function toDraftInput(item: WorklistItem): DraftInput {
  return {
    artist: item.artist,
    name: item.name,
    significance: SIGNIFICANCE[item.reason](item.bestRank),
    chartedIn: item.countries.map((c) => `${c.cc}#${c.rank}`),
  };
}

/**
 * Draft one blurb for a worklist item end to end. The fail-closed boundary: a
 * throw from the drafter (subprocess down, timeout, bad output) drops only this
 * card as null, never aborting the batch. A card is still only a candidate; the
 * publish gate decides what ships.
 */
export async function draftEntry(
  item: WorklistItem,
  generatedAt: string,
  drafter: DraftClient,
): Promise<DraftResult | null> {
  try {
    return await draftBlurb(toDraftInput(item), generatedAt, drafter);
  } catch (error) {
    // Fail closed to null, but name why: a thrown draft is a drafter failure
    // (subprocess down, timeout) the batch log should surface, not silently drop.
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`drafting "${item.name}" by ${item.artist} failed: ${reason}`);
    return null;
  }
}
