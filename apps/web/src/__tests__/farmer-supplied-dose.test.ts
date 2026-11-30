import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/**
 * Owner refinement (30 Nov 2026): with no sourced dose, the spray planner asks for the farmer's own
 * label dose, saves it per farmer and product, and reuses it. Prohibited products are never offered.
 */
describe("Spray planner with the farmer's own dose", () => {
  it("never offers a prohibited product", async () => {
    const { SPRAY_PRODUCTS } = await import("@/lib/spray-planner");
    const names = SPRAY_PRODUCTS.map((p) => `${p.name} ${p.activeIngredient}`.toLowerCase()).join(" ");
    expect(SPRAY_PRODUCTS.length).toBeGreaterThan(0);
    expect(names).not.toMatch(/atrazine|paraquat|gramoxone/);
  });

  it("reads a typed dose and rejects a missing or out-of-range rate", async () => {
    const { doseFromFields, customProductKey } = await import("@/lib/spray-planner");
    const f = (o: Record<string, string>) => (k: string) => o[k];
    expect(doseFromFields(f({ rate: "1.5", unit: "kg", vol: "300", phi: "7", rei: "24" }))).toEqual({
      ratePerHa: 1.5, unit: "kg", sprayVolumeLitersPerHa: 300, phiDays: 7, reiHours: 24,
    });
    expect(doseFromFields(f({ rate: "", unit: "kg" }))).toBeNull();
    expect(doseFromFields(f({ rate: "5000", unit: "L" }))).toBeNull();
    expect(doseFromFields(f({ rate: "2", unit: "gallons" }))).toBeNull();
    expect(customProductKey("My Fungicide 50 WP")).toBe("custom:my-fungicide-50-wp");
  });

  it("never shows the unsourced registry rates and labels the result as the farmer's own", () => {
    const page = readFileSync(resolve(__dirname, "../app/[lang]/account/spray-planner/page.tsx"), "utf8");
    const lib = readFileSync(resolve(__dirname, "../lib/spray-planner.ts"), "utf8");
    for (const src of [page, lib]) {
      expect(src).not.toMatch(/recommendedRateLitersOrKgPerHa|sprayVolumeLitersPerHa:\s*c\.|preHarvestIntervalDays:\s*c\./);
    }
    expect(page).toContain("Your own dose, not a CultivaNode recommendation");
  });

  it("saves through the audited RPC and records each use", () => {
    const action = readFileSync(resolve(__dirname, "../actions/spray-planner.ts"), "utf8");
    expect(action).toContain('rpc("set_farmer_product_dose"');
    expect(action).toContain('rpc("record_farmer_product_dose_use"');
    expect(action).toContain("findProhibitedProducts");
  });
});
