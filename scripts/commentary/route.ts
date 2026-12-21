import type { Commentary } from '../../src/lib/chart-schema';
import type { CommentaryStore } from '../../src/lib/commentary-store';
import { classifyGate, deterministicChecks, type GateChecks } from '../../src/lib/gate-classifier';
import type { GroundingVerdict } from '../../src/lib/grounding';
import { lintCommentary } from '../../src/lib/no-lyric-lint';

export interface RouteDeps {
  ground: (entry: Commentary, trackKey: string) => Promise<GroundingVerdict>;
}

export interface DropRecord {
  key: string;
  reasons: string[];
  judgeFailed?: true;
  sourceLimited?: true;
}

export interface RouteResult {
  published: CommentaryStore;
  dropped: DropRecord[];
  judgedBy: Record<string, string>;
}

function failedDeterministic(entry: Commentary, checks: Omit<GateChecks, 'grounding'>): string[] {
  const failed: string[] = [];
  if (!checks.noLyric) {
    const detail = lintCommentary(entry)
      .map((risk) => `${risk.rule} ${risk.excerpt}`)
      .join('; ');
    failed.push(detail ? `no-lyric: ${detail}` : 'no-lyric');
  }
  if (!checks.sourceAuthority) failed.push('source-authority');
  if (!checks.tierConsistency) failed.push('tier-consistency');
  return failed;
}

export async function routeStore(store: CommentaryStore, deps: RouteDeps): Promise<RouteResult> {
  const published: CommentaryStore = {};
  const dropped: DropRecord[] = [];
  const judgedBy: Record<string, string> = {};

  for (const [key, entry] of Object.entries(store)) {
    const det = deterministicChecks(entry);
    const detFailures = failedDeterministic(entry, det);

    // Save judge quota for cards that pass the local checks.
    let grounded = false;
    let groundingReason: string | undefined;
    if (detFailures.length === 0) {
      const verdict = await deps.ground(entry, key);
      if (verdict.sourceLimited) {
        dropped.push({ key, reasons: [verdict.reason], sourceLimited: true });
        continue;
      }
      if (verdict.judgeFailed) {
        dropped.push({ key, reasons: [`grounding: ${verdict.reason}`], judgeFailed: true });
        continue;
      }
      grounded = verdict.grounded;
      if (verdict.model) judgedBy[key] = verdict.model;
      if (!grounded) groundingReason = verdict.reason.trim() || 'Grounding failed.';
    }

    if (classifyGate(entry.claim, { ...det, grounding: grounded }) === 'publish') {
      published[key] = entry;
      continue;
    }

    const reasons = [...detFailures];
    if (groundingReason) reasons.push(`grounding: ${groundingReason}`);
    dropped.push({ key, reasons });
  }

  return { published, dropped, judgedBy };
}
