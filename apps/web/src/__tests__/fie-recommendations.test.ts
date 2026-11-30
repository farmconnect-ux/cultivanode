import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const rpc = vi.fn();
let admin: { rpc: typeof rpc } | null = { rpc };
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient: () => admin }));

import {
  contextSnapshotHash,
  recommendationKind,
  recommendationTitle,
  recordAssistantRecommendation,
} from "@/lib/fie-recommendations";

/** PR-8 (BP-2): audited assistant answers become recommendations the farm can decide on. */

const refs = [
  { source: "farms", record_id: "f1", observed_at: "2026-11-29T06:00:00Z" },
  { source: "plots", record_id: "p1", observed_at: "2026-11-28T06:00:00Z" },
] as const;

const base = {
  traceId: "11111111-1111-4111-8111-111111111111",
  query: "Caterpillars in my maize",
  answer: "Scout twice weekly.",
  executionOutcome: "completed" as const,
  passedSafetyGuardrail: true,
  cropCycleId: "22222222-2222-4222-8222-222222222222",
  contextRefs: [...refs],
  sufficiency: { degradedGrounding: false },
};

beforeEach(() => {
  rpc.mockReset();
  admin = { rpc };
});

describe("recommendation record", () => {
  it("only a completed, guardrail-passed answer is a recommendation", () => {
    expect(recommendationKind({ executionOutcome: "completed", passedSafetyGuardrail: true })).toBe("recommendation");
    expect(recommendationKind({ executionOutcome: "fallback", passedSafetyGuardrail: true })).toBe("information");
    expect(recommendationKind({ executionOutcome: "completed", passedSafetyGuardrail: false })).toBe("information");
    expect(recommendationKind({ executionOutcome: "blocked", passedSafetyGuardrail: false })).toBe("information");
  });

  it("titles come from the question, trimmed to 160 characters", () => {
    expect(recommendationTitle("  What   to spray? ")).toBe("What to spray?");
    expect(recommendationTitle("")).toBe("Photo check");
    expect(recommendationTitle("x".repeat(300))).toHaveLength(160);
  });

  it("the context hash does not depend on reference order", () => {
    expect(contextSnapshotHash([...refs])).toBe(contextSnapshotHash([...refs].reverse()));
    expect(contextSnapshotHash([...refs])).toMatch(/^[0-9a-f]{64}$/);
    expect(contextSnapshotHash([refs[0]])).not.toBe(contextSnapshotHash([...refs]));
  });

  it("records through the server-only RPC and returns the id", async () => {
    rpc.mockResolvedValue({ data: "33333333-3333-4333-8333-333333333333", error: null });
    await expect(recordAssistantRecommendation(base)).resolves.toBe("33333333-3333-4333-8333-333333333333");
    expect(rpc).toHaveBeenCalledWith("record_fie_recommendation", expect.objectContaining({
      p_trace_id: base.traceId,
      p_kind: "recommendation",
      p_crop_cycle_id: base.cropCycleId,
      p_context_snapshot_hash: contextSnapshotHash(base.contextRefs),
    }));
  });

  it("never records a failed answer, and a database error does not throw", async () => {
    await expect(recordAssistantRecommendation({ ...base, executionOutcome: "failed" })).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: null, error: { code: "P0002" } });
    await expect(recordAssistantRecommendation(base)).resolves.toBeNull();
    rpc.mockRejectedValue(new Error("network"));
    await expect(recordAssistantRecommendation(base)).resolves.toBeNull();
    admin = null;
    await expect(recordAssistantRecommendation(base)).resolves.toBeNull();
  });
});
