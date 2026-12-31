import type { Commentary } from '../../src/lib/chart-schema';
import {
  gradeGrounding,
  JudgeAnswerSchema,
  type GroundingClient,
  type GroundingVerdict,
} from '../../src/lib/grounding';
import { assertAllowedTarget, guardedFetch, RefusedTargetError } from '../lib/outbound-fetch';
import { runCommentary } from './backend';
import { MODEL } from './codex';

export const SOURCE_TEXT_CEILING = 40_000;
export const SOURCE_LIMIT = Symbol('source limit');
type SourceResult = string | null | typeof SOURCE_LIMIT;
const MAX_SOURCE_BYTES = 4 * 1024 * 1024;

export async function fetchSourceText(
  url: string,
  fetchImpl?: typeof fetch,
): Promise<SourceResult> {
  const signal = AbortSignal.timeout(30_000);
  try {
    const res = await guardedFetch(url, { fetchImpl, signal });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      return null;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let html = '';
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_SOURCE_BYTES) {
        await reader.cancel().catch(() => undefined);
        return SOURCE_LIMIT;
      }
      html += decoder.decode(value, { stream: true });
    }
    const text = (html + decoder.decode())
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return text.length > 0 ? text : null;
  } catch (err) {
    if (err instanceof RefusedTargetError) throw err;
    return signal.aborted ? SOURCE_LIMIT : null;
  }
}

export const judgeWithCodex: GroundingClient = async (prompt) => {
  try {
    const answer = await runCommentary(prompt, JudgeAnswerSchema, 'judge');
    return { ...answer, model: `requested:${MODEL}` };
  } catch {
    return { status: 'error', reason: 'Judge invocation failed.' };
  }
};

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
  fetchSourceText: (url: string) => Promise<SourceResult>;
  judge: GroundingClient;
}

export interface GroundEntryVerdict extends GroundingVerdict {
  rejection?: {
    sourceText: string;
    rejudge: (revised: Commentary) => Promise<GroundingVerdict>;
  };
}

export async function groundEntry(
  entry: Commentary,
  deps: GroundEntryDeps,
  trackKey: string,
): Promise<GroundEntryVerdict> {
  // One refused citation disqualifies the whole card even if other sources support it.
  for (const url of entry.sources) {
    try {
      assertAllowedTarget(url);
    } catch (err) {
      return refusedVerdict(err);
    }
  }

  let texts: SourceResult[];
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

  const combined = combineSourceTexts(texts.map((text) => (text === SOURCE_LIMIT ? null : text)));
  const movement =
    entry.claim === 'why-charting' ? { trackKey, generatedAt: entry.generatedAt } : undefined;
  try {
    const verdict = combined.ok
      ? await gradeGrounding(entry, combined.sourceText, deps.judge, movement)
      : combined.verdict;
    if (!verdict.grounded && !verdict.judgeFailed && texts.includes(SOURCE_LIMIT)) {
      return {
        ...verdict,
        sourceLimited: true,
        reason: 'Citation read limit reached. No attempt charged.',
      };
    }
    if (
      verdict.substantiveRejection &&
      combined.ok &&
      texts.every((text) => typeof text === 'string')
    ) {
      const sourceText = combined.sourceText;
      return {
        ...verdict,
        rejection: {
          sourceText,
          async rejudge(revised) {
            try {
              return await gradeGrounding(revised, sourceText, deps.judge, movement, entry);
            } catch {
              return {
                grounded: false,
                judgeFailed: true,
                reason: 'Grounding judge failed; dropping the card.',
              };
            }
          },
        },
      };
    }
    return verdict;
  } catch {
    return {
      grounded: false,
      judgeFailed: true,
      reason: 'Grounding judge failed; dropping the card.',
    };
  }
}
