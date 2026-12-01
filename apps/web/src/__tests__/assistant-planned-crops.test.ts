import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * A crop saved with a planting date that has arrived must reach the farm assistant. The assistant
 * only lists cultivating cycles, so a crop left as `planning` vanished from it (Adeyemi Farms, Nov 2026).
 */

const inserts: Array<Record<string, unknown>> = [];

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/account/act", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/account/act")>();
  const builder = {
    select: () => builder,
    eq: () => builder,
    limit: () => builder,
    maybeSingle: async () => ({ data: null, error: null }),
    insert: async (row: Record<string, unknown>) => {
      inserts.push(row);
      return { error: null };
    },
  };
  return {
    ...real,
    actor: async () => ({ supabase: { from: () => builder }, uid: "u1" }),
    refreshPages: () => undefined,
    today: () => "2026-11-30",
  };
});

import { createCropCycle } from "@/actions/farm-ops";

function form(planting: string, status?: string) {
  const f = new FormData();
  f.set("farm_id", "11111111-1111-4111-8111-111111111111");
  f.set("crop_id", "maize");
  f.set("planting_date", planting);
  f.set("expected_harvest_date", "2027-03-01");
  f.set("target_area_ha", "1");
  if (status) f.set("status", status);
  return f;
}

describe("crops reach the assistant on their planting day", () => {
  it("a crop recorded with a planting date of today or earlier starts as planting", async () => {
    inserts.length = 0;
    await createCropCycle({ ok: true, message: "", at: 0 }, form("2026-11-23"));
    await createCropCycle({ ok: true, message: "", at: 0 }, form("2026-11-30"));
    expect(inserts.map((r) => r.status)).toEqual(["planting", "planting"]);
  });

  it("a crop for a later date stays planned, and a status the farmer picked is kept", async () => {
    inserts.length = 0;
    await createCropCycle({ ok: true, message: "", at: 0 }, form("2026-12-10"));
    await createCropCycle({ ok: true, message: "", at: 0 }, form("2026-11-01", "maintenance"));
    expect(inserts.map((r) => r.status)).toEqual(["planning", "maintenance"]);
  });

  it("a daily task moves planned crops to planting on their planting day", () => {
    const sql = readFileSync(resolve(__dirname, "../../../../supabase/migrations/20261130000800_advance_planted_crop_cycles.sql"), "utf8");
    expect(sql).toMatch(/set status = 'planting'/);
    expect(sql).toMatch(/where status = 'planning'\s+and planting_date <= v_today/);
    expect(sql).toContain("when 'advance_planted_crop_cycles' then");
    expect(sql).toContain("cultivanode-advance-planted-crops");
  });

  it("the assistant page tells the farmer about crops still planned", () => {
    const page = readFileSync(resolve(__dirname, "../app/[lang]/account/assistant/page.tsx"), "utf8");
    expect(page).toContain('.eq("status", "planning")');
    expect(page).toContain("plannedCycles={plannedData ?? []}");
  });
});
