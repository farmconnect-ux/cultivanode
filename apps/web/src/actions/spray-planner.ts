"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { findProhibitedProducts, planSprayFromFarmerDose, sprayPlanRunResult, sprayRefusalRunResult, type EngineRunResult, type FarmerSuppliedDose } from "@cultivanode/shared";
import { defaultLocale, hasLocale, type Locale } from "@/i18n/config";
import { createClient } from "@/lib/supabase/server";
import { recordEngineRun } from "@/lib/fie-engine-runs";
import { SPRAY_PRODUCTS, customProductKey, doseFromFields, doseFromRow, type SavedDoseRow } from "@/lib/spray-planner";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function back(lang: Locale, params: Record<string, string | number | null | undefined>): never {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") q.set(k, String(v));
  redirect(`/${lang}/account/spray-planner${q.size ? `?${q}` : ""}`);
}

/**
 * Plans a spray from the farmer's own label dose. With "remember" ticked the dose is saved for this
 * farmer and product (and reused next time); every save, change and use is audited in the database.
 */
export async function planSpray(formData: FormData): Promise<void> {
  const rawLang = String(formData.get("lang") ?? "").trim().toLowerCase();
  const lang: Locale = hasLocale(rawLang) ? rawLang : defaultLocale;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/${lang}/sign-in`);

  const productChoice = String(formData.get("product") ?? "").trim();
  const listed = SPRAY_PRODUCTS.find((p) => p.key === productChoice);
  const customName = String(formData.get("custom_name") ?? "").trim().slice(0, 120);
  const customIngredient = String(formData.get("custom_ingredient") ?? "").trim().slice(0, 120);
  const name = listed?.name ?? customName;
  const ingredient = listed?.activeIngredient ?? (customIngredient || null);
  const key = listed?.key ?? (customName ? customProductKey(customName) : "");
  const area = Number(formData.get("area"));
  const app = String(formData.get("app") ?? "");
  const harvest = String(formData.get("harvest") ?? "");
  const tank = Number(formData.get("tank") || 16);
  const keep = { product: listed ? listed.key : "custom", custom_name: listed ? null : customName, custom_ingredient: listed ? null : customIngredient, area, app, harvest: DATE.test(harvest) ? harvest : null, tank };

  if (!key || name.length < 2) back(lang, { ...keep, error: "Choose a product or type its name." });
  if (findProhibitedProducts(`${name} ${ingredient ?? ""}`).length > 0) {
    back(lang, { ...keep, error: "This product is prohibited for agricultural use in Nigeria. It cannot be planned, even with your own dose." });
  }
  if (!(area > 0 && area <= 100000) || !DATE.test(app) || !(tank > 0 && tank <= 2000)) {
    back(lang, { ...keep, error: "Enter the area in hectares, the spray date and the tank size." });
  }

  const dose = doseFromFields((k) => formData.get(k));
  const remember = formData.get("remember") === "on";
  if (dose && remember) {
    const { error } = await supabase.rpc("set_farmer_product_dose", {
      p_product_key: key,
      p_product_name: name,
      p_active_ingredient: ingredient ?? "",
      p_rate_per_ha: dose.ratePerHa,
      p_rate_unit: dose.unit,
      p_spray_volume_l_per_ha: dose.sprayVolumeLitersPerHa ?? undefined,
      p_phi_days: dose.phiDays ?? undefined,
      p_rei_hours: dose.reiHours ?? undefined,
    });
    if (error) back(lang, { ...keep, error: error.code === "22023" ? error.message : "Could not save your dose." });
  }
  let used: FarmerSuppliedDose | null = dose;
  if (!used) {
    const { data: saved } = await supabase
      .from("farmer_product_doses")
      .select("product_key, product_name, active_ingredient, rate_per_ha, rate_unit, spray_volume_l_per_ha, phi_days, rei_hours, updated_at")
      .eq("product_key", key)
      .maybeSingle();
    used = doseFromRow(saved as SavedDoseRow | null);
    if (!used) back(lang, { ...keep, error: "Enter the rate per hectare printed on your product label." });
  }

  // Record the deterministic run (RSN-AC-01): the page shows its reference beside the figures.
  const inputs = { productKey: key, productName: name, activeIngredient: ingredient, areaHectares: area, applicationDate: app,
    plannedHarvestDate: keep.harvest, knapsackTankLiters: tank, farmerDose: used };
  let result: EngineRunResult;
  try {
    result = sprayPlanRunResult(planSprayFromFarmerDose({ productName: name, activeIngredient: ingredient, areaHectares: area,
      applicationDate: app, plannedHarvestDate: keep.harvest, knapsackTankLiters: tank, farmerDose: used }));
  } catch (e) {
    result = sprayRefusalRunResult(e instanceof Error ? e.message : "");
  }
  const run = await recordEngineRun(supabase, "spray_plan_farmer_dose", inputs, result);
  if (result.status === "ok" && !run) back(lang, { ...keep, error: "Could not record this calculation. Please try again." });

  if (dose && !remember) {
    // Not saved: carry it in the link so the plan is shown, nothing is stored.
    back(lang, { ...keep, rate: dose.ratePerHa, unit: dose.unit, vol: dose.sprayVolumeLitersPerHa, phi: dose.phiDays, rei: dose.reiHours, plan: 1, run: run?.calculationRunId });
  }
  await supabase.rpc("record_farmer_product_dose_use", { p_product_key: key, p_context: { area_ha: area, application_date: app, calculation_run_id: run?.calculationRunId ?? null } });
  revalidatePath(`/${lang}/account/spray-planner`);
  back(lang, { ...keep, plan: 1, run: run?.calculationRunId });
}

export async function forgetSprayDose(formData: FormData): Promise<void> {
  const rawLang = String(formData.get("lang") ?? "").trim().toLowerCase();
  const lang: Locale = hasLocale(rawLang) ? rawLang : defaultLocale;
  const key = String(formData.get("product_key") ?? "").trim();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/${lang}/sign-in`);
  if (!/^[a-z0-9][a-z0-9:_-]{1,79}$/.test(key)) return;
  const { error } = await supabase.rpc("clear_farmer_product_dose", { p_product_key: key });
  if (error) throw new Error("Could not forget this dose.");
  revalidatePath(`/${lang}/account/spray-planner`);
}
