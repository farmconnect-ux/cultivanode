import "server-only";
import { createHash } from "node:crypto";
import type { AuditContextReference } from "@cultivanode/shared";
import { logger } from "@/lib/logger";
import { createServiceClient } from "@/lib/supabase/admin";

/**
 * PR-8 (blueprint BP-2, RSN-AC-04): store an audited assistant answer as a recommendation the farm can
 * decide on. The database copies provider, model, prompt version, context refs and memory ids from the
 * audit row with the same trace id, so this only sends what the audit row does not hold.
 *
 * Called after the audit row is written. A failure here never hides the answer: it is logged and the
 * route returns `recommendationId: null`.
 */
export type AssistantRecommendationInput = {
  traceId: string;
  query: string;
  answer: string;
  executionOutcome: "completed" | "fallback" | "blocked" | "failed";
  passedSafetyGuardrail: boolean;
  cropCycleId?: string | null;
  contextRefs: AuditContextReference[];
  sufficiency: Record<string, unknown>;
};

export function recommendationKind(input: Pick<AssistantRecommendationInput, "executionOutcome" | "passedSafetyGuardrail">): "recommendation" | "information" {
  return input.executionOutcome === "completed" && input.passedSafetyGuardrail ? "recommendation" : "information";
}

export function recommendationTitle(query: string): string {
  const q = query.replace(/\s+/g, " ").trim();
  if (q.length < 3) return "Photo check";
  return q.length > 160 ? `${q.slice(0, 157)}...` : q;
}

/** sha256 of the context references in a stable order: the same evidence gives the same hash. */
export function contextSnapshotHash(refs: AuditContextReference[]): string {
  const stable = [...refs]
    .map((r) => `${r.source}|${r.record_id}|${r.observed_at ?? ""}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(stable).digest("hex");
}

export async function recordAssistantRecommendation(input: AssistantRecommendationInput): Promise<string | null> {
  if (input.executionOutcome === "failed" || !input.answer.trim()) return null;
  const admin = createServiceClient();
  if (!admin) return null;
  try {
    const { data, error } = await admin.rpc("record_fie_recommendation", {
      p_trace_id: input.traceId,
      p_kind: recommendationKind(input),
      p_title: recommendationTitle(input.query),
      p_summary: input.answer.slice(0, 4000),
      ...(input.cropCycleId ? { p_crop_cycle_id: input.cropCycleId } : {}),
      p_sufficiency: JSON.parse(JSON.stringify(input.sufficiency)),
      p_context_snapshot_hash: contextSnapshotHash(input.contextRefs),
    });
    if (error) {
      logger.warn("fie_recommendation_not_recorded", { traceId: input.traceId, code: error.code ?? "unknown" });
      return null;
    }
    return typeof data === "string" ? data : null;
  } catch {
    logger.warn("fie_recommendation_not_recorded", { traceId: input.traceId, code: "exception" });
    return null;
  }
}
