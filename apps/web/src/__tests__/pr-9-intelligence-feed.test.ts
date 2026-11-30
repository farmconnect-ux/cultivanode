import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { evidenceFacts, evidenceRefs, missingInformation, monitorLabel, toRecommendationView } from "@/lib/intelligence";

const NOW = new Date("2026-11-30T06:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({
  id: "r1", kind: "recommendation", title: "Scout for armyworm", summary: "Scout twice weekly.", status: "open",
  sufficiency: { missingInformation: ["soil test", "", 3], degradedGrounding: true },
  evidence_refs: [{ source: "farms", record_id: "f1", observed_at: "2026-11-29T06:00:00Z" }, { bad: true }],
  created_at: "2026-11-29T06:00:00Z", expires_at: "2026-12-29T06:00:00Z",
  ...over,
});

describe("PR-9 intelligence feed", () => {
  it("reads evidence, missing facts and grounding from the stored row", () => {
    const v = toRecommendationView(row(), NOW)!;
    expect(v.evidence).toEqual([{ source: "farms", recordId: "f1", observedAt: "2026-11-29T06:00:00Z" }]);
    expect(v.missing).toEqual(["soil test"]);
    expect(v.degraded).toBe(true);
    expect(v.canDecide).toBe(true);
  });

  it("an open row past its expiry shows as expired and cannot be decided", () => {
    const v = toRecommendationView(row({ expires_at: "2026-11-30T05:00:00Z" }), NOW)!;
    expect(v.status).toBe("expired");
    expect(v.canDecide).toBe(false);
  });

  it("a decided row cannot be decided again", () => {
    expect(toRecommendationView(row({ status: "accepted" }), NOW)!.canDecide).toBe(false);
  });

  it("drops unknown kinds", () => {
    expect(toRecommendationView(row({ kind: "spam" }), NOW)).toBeNull();
  });

  it("tolerates junk jsonb", () => {
    expect(evidenceRefs("x")).toEqual([]);
    expect(missingInformation(null)).toEqual([]);
    expect(evidenceFacts([1, 2])).toEqual([]);
  });

  it("shows alert facts as label/value pairs and names monitors", () => {
    expect(evidenceFacts({ needed: 4, free: 3, nested: { a: 1 } })).toEqual([["Needed", "4"], ["Free", "3"]]);
    expect(monitorLabel("inventory_shortfall_before_operation")).toBe("Inventory shortfall before operation");
  });

  it("the feed is in the farmer nav and the actions use the checked RPCs", () => {
    const nav = readFileSync(resolve(__dirname, "../components/ds/nav-config.ts"), "utf8");
    expect(nav).toContain('href: "/account/intelligence"');
    const actions = readFileSync(resolve(__dirname, "../actions/intelligence.ts"), "utf8");
    for (const rpc of ["decide_fie_recommendation", "record_fie_recommendation_outcome", "respond_to_intelligence_event"]) expect(actions).toContain(rpc);
    expect(actions).not.toMatch(/\.from\("fie_recommendations"\)\s*\.(insert|update|delete)/);
  });
});
