import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@cultivanode/shared";

vi.mock("server-only", () => ({}));

import type { VerifiedAiFarmCallerContext } from "@/lib/engines-api-helper";
import { getLiveFarmContextSnapshot, parsePlannedInputs } from "@/lib/farm-context/live-farm-context.service";

/** Audit PR-6a: equipment (LFC domain 13) and planned inputs / notes on operations. */

const FARM_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-11-23T06:00:00Z");

type Response = { data: unknown; error: unknown };

function buildClient(responses: Record<string, Response>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "not", "gte", "gt", "lte", "or", "order", "limit", "range"]) {
      builder[method] = vi.fn((...args: unknown[]) => {
        calls.push({ table, method, args });
        return builder;
      });
    }
    builder.maybeSingle = vi.fn(async () => responses[table] ?? { data: null, error: null });
    builder.then = (resolve: (v: unknown) => void) => resolve(responses[table] ?? { data: [], error: null });
    return builder;
  });
  return { calls, from, auth: { getUser: vi.fn() } };
}

function caller(client: ReturnType<typeof buildClient>) {
  return {
    user: { id: USER_ID } as VerifiedAiFarmCallerContext["user"],
    farmId: FARM_ID,
    client: client as unknown as SupabaseClient<Database>,
    verifiedAt: "2026-11-23T05:00:00Z",
  };
}

const base: Record<string, Response> = {
  farms: {
    data: { id: FARM_ID, name: "Farm", zone: null, state: "Oyo", lga: null, location: null, soil_information: {}, updated_at: "2026-11-01T00:00:00Z" },
    error: null,
  },
  plots: { data: [], error: null },
};

const equipment = [
  { id: "e1", equipment_name: "Knapsack sprayer", category: "knapsack_sprayer", quantity: 1, condition: "needs_repair", created_at: "2026-11-10T00:00:00Z" },
  { id: "e2", equipment_name: "Gloves", category: "ppe", quantity: 0, condition: "good", created_at: "2026-11-09T00:00:00Z" },
  { id: "e3", equipment_name: "Scale", category: "scale", quantity: 1, condition: "good", created_at: "2026-11-08T00:00:00Z" },
];

describe("PR-6a: equipment domain", () => {
  it("reads this farm's equipment, flags what needs attention, and cites every record", async () => {
    const client = buildClient({ ...base, farm_equipment_assets: { data: equipment, error: null } });
    const snap = await getLiveFarmContextSnapshot(caller(client), { now: NOW });
    const d = snap.domains.equipment_and_iot_telemetry;
    expect(d.status).toBe("ok");
    expect(d.missingFields).toEqual([]);
    expect(d.data?.equipmentAssets?.map((e) => [e.equipmentId, e.needsAttention, e.state])).toEqual([
      ["e1", true, "unverified_provisional"],
      ["e2", true, "unverified_provisional"],
      ["e3", false, "unverified_provisional"],
    ]);
    const refs = snap.auditContextRefs.filter((r) => r.source === "farm_equipment_assets").map((r) => r.record_id).sort();
    expect(refs).toEqual(["e1", "e2", "e3"]);
    expect(client.calls).toContainEqual({ table: "farm_equipment_assets", method: "eq", args: ["farm_id", FARM_ID] });
  });

  it("fails the domain explicitly when the equipment query fails (unknown, not empty)", async () => {
    const client = buildClient({ ...base, farm_equipment_assets: { data: null, error: { code: "57014", message: "statement timeout" } } });
    const snap = await getLiveFarmContextSnapshot(caller(client), { now: NOW });
    expect(snap.domains.equipment_and_iot_telemetry.status).toBe("error");
  });

  it("reports the domain empty when the farm has no machinery, sensors or equipment", async () => {
    const client = buildClient({ ...base });
    const snap = await getLiveFarmContextSnapshot(caller(client), { now: NOW });
    expect(snap.domains.equipment_and_iot_telemetry.status).toBe("empty");
    expect(snap.domains.equipment_and_iot_telemetry.data?.equipmentAssets).toEqual([]);
  });
});

describe("PR-6a: planned inputs on operations", () => {
  it("keeps named inputs with a valid quantity and unit, and drops what it cannot read", () => {
    expect(
      parsePlannedInputs([
        { name: "Urea", quantity: 2, unit: "bags" },
        { product: "NPK 15-15-15", quantity: "1.5", unit: "bags" },
        "Gloves",
        { name: "Bad qty", quantity: -3, unit: "kg" },
        { quantity: 5 },
        null,
        42,
      ]),
    ).toEqual([
      { name: "Urea", quantity: 2, unit: "bags" },
      { name: "NPK 15-15-15", quantity: 1.5, unit: "bags" },
      { name: "Gloves", quantity: null, unit: null },
      { name: "Bad qty", quantity: null, unit: "kg" },
    ]);
    expect(parsePlannedInputs({ not: "an array" })).toEqual([]);
    expect(parsePlannedInputs(null)).toEqual([]);
  });

  it("caps the list at 20 entries", () => {
    expect(parsePlannedInputs(Array.from({ length: 30 }, (_, i) => `item ${i}`))).toHaveLength(20);
  });
});
