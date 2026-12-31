import { CommentarySchema, type Commentary } from '../../src/lib/chart-schema';
import type { CommentaryStore } from '../../src/lib/commentary-store';
import { classifyGate, deterministicChecks, type GateChecks } from '../../src/lib/gate-classifier';
import { lintCommentary } from '../../src/lib/no-lyric-lint';
import type { GroundEntryVerdict } from './ground';
import { buildRepairPrompt, RepairAnswerSchema, type RepairClient } from './repair';

export interface RouteDeps {
  ground: (entry: Commentary, trackKey: string) => Promise<GroundEntryVerdict>;
  repair?: RepairClient;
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
  repairCalls: number;
  repairFailures: number;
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
  let repairCalls = 0;
  let repairFailures = 0;

  for (const [key, entry] of Object.entries(store)) {
    let candidate = entry;
    let det = deterministicChecks(entry);
    const detFailures = failedDeterministic(entry, det);

    // Save judge quota for cards that pass the local checks.
    let grounded = false;
    let groundingReason: string | undefined;
    if (detFailures.length === 0) {
      let verdict = await deps.ground(entry, key);
      const { rejection } = verdict;
      if (
        deps.repair &&
        rejection &&
        !verdict.grounded &&
        !verdict.sourceLimited &&
        !verdict.judgeFailed
      ) {
        repairCalls++;
        try {
          const reply = RepairAnswerSchema.parse(
            await deps.repair(buildRepairPrompt(entry, key, verdict.reason, rejection.sourceText)),
          );
          if (reply.revision) {
            const parsed = CommentarySchema.safeParse({
              ...entry,
              ...reply.revision,
              detail: reply.revision.detail ?? undefined,
            });
            if (parsed.success) {
              const revised = parsed.data;
              const checks = deterministicChecks(revised);
              if (failedDeterministic(revised, checks).length === 0) {
                verdict = await rejection.rejudge(revised);
                candidate = revised;
                det = checks;
              }
            }
          }
        } catch {
          repairFailures++;
          console.warn(`Repair failed for "${key}"; keeping the original grounding rejection.`);
        }
      }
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
      published[key] = candidate;
      continue;
    }

    const reasons = [...detFailures];
    if (groundingReason) reasons.push(`grounding: ${groundingReason}`);
    dropped.push({ key, reasons });
  }

  return { published, dropped, judgedBy, repairCalls, repairFailures };
}
