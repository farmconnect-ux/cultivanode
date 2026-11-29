import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@cultivanode/shared";

vi.mock("server-only", () => ({}));

import { loadAppliedOperationInputs } from "@/lib/farm-context/live-farm-context.service";

/** Audit PR-6b (decision D5): inputs used on an operation are stock consumptions linked to it. */

const FARM_ID = "11111111-1111-4111-8111-111111111111";
type Response = { data: unknown; error: unknown };

function buildClient(responses: Record<string, Response>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "order", "limit"]) {
      builder[method] = vi.fn((...args: unknown[]) => {
        calls.push({ table, method, args });
        return builder;
      });
    }
    builder.then = (ok: (v: unknown) => void) => ok(responses[table] ?? { data: [], error: null });
    return builder;
  });
  return { calls, client: { from } as unknown as SupabaseClient<Database> };
}

const txs = [
  { id: "t1", operation_id: "op1", inventory_id: "i1", quantity: 2, created_at: "2026-11-20T08:00:00Z" },
  { id: "t2", operation_id: "op1", inventory_id: "i1", quantity: 1.5, created_at: "2026-11-21T08:00:00Z" },
  { id: "t3", operation_id: "op2", inventory_id: "i2", quantity: 1, created_at: "2026-11-22T08:00:00Z" },
];
const inv = [
  { id: "i1", item_name: "Urea 50kg", unit: "bags" },
  { id: "i2", item_name: "Emamectin", unit: "liters" },
];

describe("PR-6b: inputs recorded as used", () => {
  it("sums consumptions per operation and item, scoped to this farm, and cites each record", async () => {
    const { client, calls } = buildClient({ farm_inventory_transactions: { data: txs, error: null }, farm_inventory: { data: inv, error: null } });
    const r = await loadAppliedOperationInputs(client, FARM_ID, ["op1", "op2"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.byOperation.get("op1")).toEqual([{ inventoryId: "i1", name: "Urea 50kg", quantity: 3.5, unit: "bags" }]);
    expect(r.byOperation.get("op2")).toEqual([{ inventoryId: "i2", name: "Emamectin", quantity: 1, unit: "liters" }]);
    expect(r.sourceRefs.map((s) => s.record_id)).toEqual(["t1", "t2", "t3"]);
    expect(r.sourceRefs.every((s) => s.source === "farm_inventory_transactions")).toBe(true);
    const txCalls = calls.filter((c) => c.table === "farm_inventory_transactions");
    expect(txCalls).toContainEqual({ table: "farm_inventory_transactions", method: "eq", args: ["farm_id", FARM_ID] });
    expect(txCalls).toContainEqual({ table: "farm_inventory_transactions", method: "eq", args: ["transaction_type", "consumption"] });
    expect(calls).toContainEqual({ table: "farm_inventory", method: "eq", args: ["farm_id", FARM_ID] });
  });

  it("reports a failed read as an error, never as nothing used", async () => {
    const { client } = buildClient({ farm_inventory_transactions: { data: null, error: { code: "42501", message: "denied" } } });
    expect(await loadAppliedOperationInputs(client, FARM_ID, ["op1"])).toEqual({ ok: false });
    const { client: c2 } = buildClient({ farm_inventory_transactions: { data: txs, error: null }, farm_inventory: { data: null, error: { code: "500" } } });
    expect(await loadAppliedOperationInputs(c2, FARM_ID, ["op1"])).toEqual({ ok: false });
  });

  it("makes no query when there are no operations", async () => {
    const { client, calls } = buildClient({});
    const r = await loadAppliedOperationInputs(client, FARM_ID, []);
    expect(r).toEqual({ ok: true, byOperation: new Map(), sourceRefs: [] });
    expect(calls).toHaveLength(0);
  });

  it("the crop page records use through the RPC and plans with a stock link", () => {
    const action = readFileSync(resolve(__dirname, "../actions/farm-ops.ts"), "utf8");
    expect(action).toContain('rpc("record_operation_input"');
    expect(action).toMatch(/inventory_id: itemId/);
    const page = readFileSync(resolve(__dirname, "../app/[lang]/account/crops/[id]/page.tsx"), "utf8");
    expect(page).toContain("recordOperationInput");
    expect(page).toContain("planOperationInput");
  });
});
