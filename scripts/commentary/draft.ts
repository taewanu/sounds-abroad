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

const execFileAsync = promisify(execFile);

export const DRAFTER_MODEL = 'opus';

export function describeSubprocessFailure(error: unknown, timeoutMs: number): string {
  const e = error as {
    killed?: boolean;
    signal?: unknown;
    code?: unknown;
    stderr?: unknown;
  };
  const stderr = typeof e.stderr === 'string' ? e.stderr.trim().split('\n').at(-1) : '';
  const tail = stderr ? `: ${stderr}` : '';
  // The timeout sends SIGTERM, so other signals indicate a different failure.
  if (e.killed) {
    const signal = typeof e.signal === 'string' ? e.signal : null;
    return signal && signal !== 'SIGTERM'
      ? `drafter killed by ${signal}${tail}`
      : `drafter timed out after ${timeoutMs / 1000}s${tail}`;
  }
  // Node includes the entire prompt in the error message for a nonzero exit.
  if (typeof e.code === 'number') {
    return `drafter exited ${e.code}${tail}`;
  }
  return `drafter failed${tail || `: ${String(error)}`}`;
}

// Noninteractive research requires both enabling web tools and granting permission to use them.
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

export function toDraftInput(item: WorklistItem): DraftInput {
  return {
    artist: item.artist,
    name: item.name,
    significance: SIGNIFICANCE[item.reason](item.bestRank),
    chartedIn: item.countries.map((c) => `${c.cc}#${c.rank}`),
  };
}

export async function draftEntry(
  item: WorklistItem,
  generatedAt: string,
  drafter: DraftClient,
): Promise<DraftResult | null> {
  try {
    return await draftBlurb(toDraftInput(item), generatedAt, drafter);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`drafting "${item.name}" by ${item.artist} failed: ${reason}`);
    return null;
  }
}
