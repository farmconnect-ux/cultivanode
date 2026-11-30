import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ENGINE_REGISTRY,
  engineMayProduceNumbers,
  fertiliserRunResult,
  normaliseReasonCode,
  planSprayFromFarmerDose,
  sprayPlanRunResult,
  sprayRefusalRunResult,
} from "@cultivanode/shared";

const root = resolve(__dirname, "../../../..");
const migration = readFileSync(resolve(root, "supabase/migrations/20261130000500_fie_engine_registry.sql"), "utf8");

describe("PR-12 engine registry", () => {
  it("keeps the code registry and the database seed in step", () => {
    for (const e of Object.values(ENGINE_REGISTRY)) {
      const row = new RegExp(`\\('${e.key}', '${e.version.replace(/\./g, "\\.")}',[\\s\\S]*?'(approved|provisional|retired)',`);
      const m = migration.match(row);
      expect(m, `${e.key} ${e.version} is seeded`).not.toBeNull();
      expect(m?.[1]).toBe(e.approval);
    }
  });

  it("lets only approved engines produce numbers; fertiliser stays provisional", () => {
    expect(engineMayProduceNumbers("spray_plan_farmer_dose")).toBe(true);
    expect(engineMayProduceNumbers("fertiliser_recommendation")).toBe(false);
    expect(engineMayProduceNumbers("made_up")).toBe(false);
  });

  it("reduces a spray plan to an ok run only when the farmer supplied the dose", () => {
    const base = { productName: "Dithane M-45", activeIngredient: "Mancozeb", areaHectares: 2, applicationDate: "2026-12-01", plannedHarvestDate: null, knapsackTankLiters: 16 };
    const none = sprayPlanRunResult(planSprayFromFarmerDose({ ...base, farmerDose: null }));
    expect(none).toEqual({ status: "insufficient_evidence", outputs: {}, reasonCodes: ["farmer_dose_required"] });
    const ok = sprayPlanRunResult(planSprayFromFarmerDose({ ...base, farmerDose: { ratePerHa: 2, unit: "kg", sprayVolumeLitersPerHa: 200 } }));
    expect(ok.status).toBe("ok");
    expect(ok.outputs).toMatchObject({ ratePerHa: 2, unit: "kg", totalChemicalRequiredLitersOrKg: 4, totalWaterVolumeLiters: 400 });
  });

  it("records a prohibited product as refused, with no numbers", () => {
    expect(sprayRefusalRunResult("CRITICAL CHEMICAL SAFETY ERROR: prohibited")).toEqual({ status: "refused", outputs: {}, reasonCodes: ["prohibited_product"] });
  });

  it("reduces a fertiliser refusal to a reason code", () => {
    const r = fertiliserRunResult({
      ok: false, status: "insufficient_evidence", reasonCode: "protocol_provisional_not_approved",
      message: "x", missingRequirements: [], guidance: "y",
    });
    expect(r).toEqual({ status: "insufficient_evidence", outputs: {}, reasonCodes: ["protocol_provisional_not_approved"] });
    expect(normaliseReasonCode("Soil Farm-Mismatch")).toBe("soil_farm_mismatch");
  });

  it("records a run wherever an engine's figures are shown", () => {
    const fert = readFileSync(resolve(__dirname, "../app/api/engines/agronomy/fertiliser/route.ts"), "utf8");
    const spray = readFileSync(resolve(__dirname, "../actions/spray-planner.ts"), "utf8");
    const page = readFileSync(resolve(__dirname, "../app/[lang]/account/spray-planner/page.tsx"), "utf8");
    expect(fert).toMatch(/recordEngineRun\([\s\S]*"fertiliser_recommendation"/);
    expect(fert).toMatch(/result\.ok && !run/);
    expect(spray).toMatch(/recordEngineRun\(supabase, "spray_plan_farmer_dose"/);
    expect(page).toMatch(/runVerified &&/);
  });
});
