import {
  draftBlurb,
  RawDraftSchema,
  type DraftClient,
  type DraftInput,
  type DraftResult,
} from '../../src/lib/drafting';
import { runCommentary } from './backend';
import { MODEL } from './codex';
import type { WorklistItem, WorklistReason } from './worklist';

export const draftWithCodex: DraftClient = async (prompt) => {
  const { draft } = await runCommentary(prompt, RawDraftSchema, 'draft');
  const model = `requested:${MODEL}`;
  if (draft.outcome === 'no-stated-cause') return { ...draft, model };
  return { ...draft, detail: draft.detail ?? undefined, model };
};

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
