import { execFile } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

import type { Commentary } from '../../src/lib/chart-schema';
import { CLAUDE_ISOLATION_ARGS, CLAUDE_OUTPUT_ARGS } from '../../src/lib/claude-output';
import {
  gradeGrounding,
  JUDGE_JSON_SCHEMA,
  parseJudgeEnvelope,
  type GroundingClient,
  type GroundingVerdict,
} from '../../src/lib/grounding';
import { assertAllowedTarget, guardedFetch, RefusedTargetError } from '../lib/outbound-fetch';

const execFileAsync = promisify(execFile);

// Cap each page to leave room for the other sources.
export const SOURCE_TEXT_CEILING = 40_000;

export const JUDGE_MODEL = 'opus';

export async function fetchSourceText(
  url: string,
  fetchImpl?: typeof fetch,
): Promise<string | null> {
  try {
    const res = await (fetchImpl ? fetchImpl(url) : guardedFetch(url));
    if (!res.ok) return null;
    const text = (await res.text())
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return text.length > 0 ? text : null;
  } catch (err) {
    if (err instanceof RefusedTargetError) throw err;
    return null;
  }
}

export function createClaudeJudge(timeoutMs = 60_000): GroundingClient {
  return async (prompt) => {
    try {
      const command = execFileAsync(
        'claude',
        [
          '-p',
          ...CLAUDE_OUTPUT_ARGS,
          '--json-schema',
          JUDGE_JSON_SCHEMA,
          '--model',
          JUDGE_MODEL,
          '--tools',
          '',
          ...CLAUDE_ISOLATION_ARGS,
        ],
        { timeout: timeoutMs, maxBuffer: 1024 * 1024 },
      );
      // A multilingual prompt can exceed Linux's limit for one command-line argument.
      const { stdin } = command.child;
      if (!stdin) throw new Error('Judge stdin unavailable.');
      const [{ stdout }] = await Promise.all([command, pipeline([prompt], stdin)]);
      return parseJudgeEnvelope(stdout);
    } catch {
      return { status: 'error', reason: 'Judge invocation failed.' };
    }
  };
}

// The judge can accept partial evidence only if the available sources still state every claim.
export function combineSourceTexts(
  texts: Array<string | null>,
): { ok: true; sourceText: string } | { ok: false; verdict: GroundingVerdict } {
  const loaded = texts.filter((t) => t !== null).map((t) => t.slice(0, SOURCE_TEXT_CEILING));

  if (loaded.length === 0) {
    return {
      ok: false,
      verdict: {
        grounded: false,
        reason: `All ${texts.length} cited source(s) failed to fetch; dropping the card.`,
      },
    };
  }

  return {
    ok: true,
    sourceText: loaded.join('\n\n'),
  };
}

function refusedVerdict(err: unknown): GroundingVerdict {
  return {
    grounded: false,
    reason: `Cited source is a refused target: ${err instanceof Error ? err.message : String(err)}`,
  };
}

export interface GroundEntryDeps {
  fetchSourceText: (url: string) => Promise<string | null>;
  judge: GroundingClient;
}

export async function groundEntry(
  entry: Commentary,
  deps: GroundEntryDeps,
): Promise<GroundingVerdict> {
  // One refused citation disqualifies the whole card even if other sources support it.
  for (const url of entry.sources) {
    try {
      assertAllowedTarget(url);
    } catch (err) {
      return refusedVerdict(err);
    }
  }

  let texts: Array<string | null>;
  try {
    texts = await Promise.all(
      entry.sources.map(async (url) => {
        try {
          return await deps.fetchSourceText(url);
        } catch (err) {
          if (err instanceof RefusedTargetError) throw err;
          return null;
        }
      }),
    );
  } catch (err) {
    if (!(err instanceof RefusedTargetError)) throw err;
    return refusedVerdict(err);
  }

  const combined = combineSourceTexts(texts);
  if (!combined.ok) return combined.verdict;
  try {
    return await gradeGrounding(entry, combined.sourceText, deps.judge);
  } catch {
    return {
      grounded: false,
      judgeFailed: true,
      reason: 'Grounding judge failed; dropping the card.',
    };
  }
}
