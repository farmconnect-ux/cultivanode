import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { planSprayFromFarmerDose, sprayPlanRunResult, type SprayPlan } from "@cultivanode/shared";
import { forgetSprayDose, planSpray } from "@/actions/spray-planner";
import { PageHeader } from "@/components/ds/page-header";
import { Chip, Pill, Section, Split, Stack } from "@/components/live/kit";
import { hasLocale } from "@/i18n/config";
import { requireAccount } from "@/lib/account/session";
import { SPRAY_PRODUCTS, customProductKey, doseFromFields, doseFromRow, type SavedDoseRow } from "@/lib/spray-planner";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Spray planner" };

const input = "w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-md";
const fieldLabel = "flex flex-col gap-1 font-label-md text-label-md text-on-surface";

export default async function Page({ params, searchParams }: PageProps<"/[lang]/account/spray-planner">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireAccount(lang);
  const sp = (await searchParams) as Record<string, string | string[] | undefined>;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");

  const supabase = await createClient();
  const { data } = await supabase
    .from("farmer_product_doses")
    .select("product_key, product_name, active_ingredient, rate_per_ha, rate_unit, spray_volume_l_per_ha, phi_days, rei_hours, updated_at")
    .order("updated_at", { ascending: false });
  const saved = (data ?? []) as SavedDoseRow[];

  const productChoice = get("product");
  const listed = SPRAY_PRODUCTS.find((p) => p.key === productChoice);
  const customName = get("custom_name");
  const key = listed?.key ?? (customName ? customProductKey(customName) : "");
  const savedRow = saved.find((r) => r.product_key === key);
  const urlDose = doseFromFields(get);
  const dose = urlDose ?? doseFromRow(savedRow);
  const prefill = dose ?? null;
  const today = new Date().toISOString().slice(0, 10);

  let plan: SprayPlan | null = null;
  let planError: string | null = null;
  if (get("plan") && key) {
    try {
      plan = planSprayFromFarmerDose({
        productName: listed?.name ?? customName,
        activeIngredient: listed?.activeIngredient ?? (get("custom_ingredient") || null),
        areaHectares: Number(get("area")),
        applicationDate: get("app"),
        plannedHarvestDate: get("harvest") || null,
        knapsackTankLiters: Number(get("tank") || 16),
        farmerDose: dose,
      });
    } catch (e) {
      planError = e instanceof Error ? e.message : "Could not plan this spray.";
    }
  }
  const unit = plan?.doseSource?.unit ?? "L";

  // Figures are shown only beside a recorded engine run whose outputs match them (RSN-AC-01).
  const runId = /^[0-9a-f-]{36}$/i.test(get("run")) ? get("run") : "";
  let runVerified = false;
  if (plan && plan.doseStatus === "farmer_supplied" && runId) {
    const { data: run } = await (supabase as unknown as SupabaseClient)
      .from("fie_calculation_runs")
      .select("id, engine_key, result_status, outputs")
      .eq("id", runId)
      .maybeSingle();
    const expected = sprayPlanRunResult(plan).outputs as Record<string, unknown>;
    const stored = (run?.outputs ?? {}) as Record<string, unknown>;
    runVerified =
      run?.engine_key === "spray_plan_farmer_dose" &&
      run?.result_status === "ok" &&
      Object.entries(expected).every(([k, v]) => String(stored[k] ?? null) === String(v ?? null));
  }

  return (
    <Stack>
      <PageHeader
        eyebrow={<Chip icon="water_drop">Spray planning from your own label</Chip>}
        title="Spray planner"
        description="CultivaNode does not give spray doses. Enter the rate printed on your own product label and we work out how much product and water you need. Your dose is saved for that product so you only enter it once."
      />
      {get("error") && (
        <p role="alert" className="rounded-lg bg-error-container px-space-md py-space-sm text-on-error-container">{get("error")}</p>
      )}
      <Split
        wide={
          <>
            <Section title="Plan a spray" icon="pest_control">
              <form action={planSpray} className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
                <input type="hidden" name="lang" value={lang} />
                <label className={`${fieldLabel} sm:col-span-2`}>
                  Product
                  <select name="product" defaultValue={listed ? listed.key : productChoice === "custom" ? "custom" : ""} className={input} required>
                    <option value="" disabled>Choose a product</option>
                    {SPRAY_PRODUCTS.map((p) => (
                      <option key={p.key} value={p.key}>{p.name}</option>
                    ))}
                    <option value="custom">Another product (type its name below)</option>
                  </select>
                </label>
                <label className={fieldLabel}>
                  Other product name
                  <input name="custom_name" defaultValue={customName} maxLength={120} className={input} placeholder="As written on the pack" />
                </label>
                <label className={fieldLabel}>
                  Active ingredient (optional)
                  <input name="custom_ingredient" defaultValue={get("custom_ingredient")} maxLength={120} className={input} />
                </label>
                <label className={fieldLabel}>
                  Area to spray (hectares)
                  <input name="area" type="number" step="0.01" min="0.01" max="100000" defaultValue={get("area") || "1"} className={input} required />
                </label>
                <label className={fieldLabel}>
                  Knapsack tank size (litres)
                  <input name="tank" type="number" step="1" min="1" max="2000" defaultValue={get("tank") || "16"} className={input} required />
                </label>
                <label className={fieldLabel}>
                  Spray date
                  <input name="app" type="date" defaultValue={get("app") || today} className={input} required />
                </label>
                <label className={fieldLabel}>
                  Planned harvest date (optional)
                  <input name="harvest" type="date" defaultValue={get("harvest")} className={input} />
                </label>

                <fieldset className="flex flex-col gap-space-sm rounded-lg border border-outline-variant p-space-md sm:col-span-2">
                  <legend className="px-1 font-label-md text-label-md">Your dose, from the product label</legend>
                  <p className="text-body-sm text-on-surface-variant">
                    {savedRow
                      ? `Using the dose you saved for ${savedRow.product_name}. Change it here if your label says something different.`
                      : "CultivaNode has no verified dose for this product. Copy the rate for your crop from the label."}
                  </p>
                  <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
                    <label className={fieldLabel}>
                      Rate per hectare
                      <span className="flex gap-2">
                        <input name="rate" type="number" step="0.001" min="0.001" max="1000" defaultValue={prefill?.ratePerHa ?? ""} className={input} />
                        <select name="unit" defaultValue={prefill?.unit ?? "L"} className={input} aria-label="Unit">
                          <option value="L">L/ha</option>
                          <option value="kg">kg/ha</option>
                        </select>
                      </span>
                    </label>
                    <label className={fieldLabel}>
                      Spray water volume (L/ha, optional)
                      <input name="vol" type="number" step="1" min="1" max="5000" defaultValue={prefill?.sprayVolumeLitersPerHa ?? ""} className={input} />
                    </label>
                    <label className={fieldLabel}>
                      Pre-Harvest Interval (days, optional)
                      <input name="phi" type="number" step="1" min="0" max="365" defaultValue={prefill?.phiDays ?? ""} className={input} />
                    </label>
                    <label className={fieldLabel}>
                      Re-Entry Interval (hours, optional)
                      <input name="rei" type="number" step="1" min="0" max="720" defaultValue={prefill?.reiHours ?? ""} className={input} />
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-body-sm">
                    <input type="checkbox" name="remember" defaultChecked />
                    Remember this dose for this product
                  </label>
                </fieldset>
                <button type="submit" className="rounded-lg bg-primary px-space-md py-2 font-label-md text-label-md text-on-primary sm:col-span-2">
                  Work out the quantities
                </button>
              </form>
            </Section>

            {planError && <p role="alert" className="rounded-lg bg-error-container px-space-md py-space-sm text-on-error-container">{planError}</p>}
            {plan && (
              <Section
                title={`Plan for ${plan.productName}`}
                icon="science"
                action={plan.doseStatus === "farmer_supplied" ? <Pill tone="caution" icon="person">Your own dose, not a CultivaNode recommendation</Pill> : <Pill tone="neutral">No dose</Pill>}
              >
                <div className="flex flex-col gap-space-sm">
                  <p className="text-body-md">{plan.message}</p>
                  {plan.doseStatus === "farmer_supplied" && !runVerified && (
                    <p className="text-body-sm text-on-surface-variant">
                      Press &quot;Work out the quantities&quot; to calculate and record this plan. Figures are shown only for a recorded calculation.
                    </p>
                  )}
                  {plan.doseStatus === "farmer_supplied" && runVerified && (
                    <dl className="grid grid-cols-1 gap-x-space-lg gap-y-1 sm:grid-cols-2">
                      <dt className="text-on-surface-variant">Your dose</dt>
                      <dd>{plan.doseSource?.ratePerHa} {unit}/ha</dd>
                      <dt className="text-on-surface-variant">Product needed for {plan.areaHectares} ha</dt>
                      <dd>{plan.totalChemicalRequiredLitersOrKg} {unit}</dd>
                      <dt className="text-on-surface-variant">Water needed</dt>
                      <dd>{plan.totalWaterVolumeLiters != null ? `${plan.totalWaterVolumeLiters} L` : "Not shown (no water volume entered)"}</dd>
                      <dt className="text-on-surface-variant">Knapsack tanks</dt>
                      <dd>{plan.knapsackTanksCount ?? "Not shown"}</dd>
                      <dt className="text-on-surface-variant">Product per tank</dt>
                      <dd>{plan.dosePerTankMlOrGrams != null ? `${plan.dosePerTankMlOrGrams} ${unit === "L" ? "mL" : "g"}` : "Not shown"}</dd>
                      <dt className="text-on-surface-variant">Earliest harvest after spraying</dt>
                      <dd>{plan.earliestSafeHarvestDate ?? "Not shown (no PHI entered)"}</dd>
                      <dt className="text-on-surface-variant">Stay out of the field for</dt>
                      <dd>{plan.reEntryIntervalHours != null ? `${plan.reEntryIntervalHours} hours` : "Not shown (no REI entered)"}</dd>
                      <dt className="text-on-surface-variant">Calculation reference</dt>
                      <dd className="font-mono text-body-sm">{runId.slice(0, 8)}</dd>
                    </dl>
                  )}
                  <ul className="list-disc pl-5 text-body-sm text-on-surface-variant">
                    {plan.safetyWarnings.map((w) => <li key={w}>{w}</li>)}
                  </ul>
                </div>
              </Section>
            )}
          </>
        }
        side={
          <Section title="Your saved doses" icon="bookmark">
            {saved.length === 0 ? (
              <p className="text-body-sm text-on-surface-variant">No saved doses yet. Doses you enter are kept here for next time.</p>
            ) : (
              <ul className="flex flex-col gap-space-sm">
                {saved.map((r) => (
                  <li key={r.product_key} className="flex items-start justify-between gap-2 rounded-lg bg-surface-container-low p-space-sm">
                    <span className="text-body-sm">
                      <strong>{r.product_name}</strong>
                      <br />
                      {Number(r.rate_per_ha)} {r.rate_unit}/ha, from your label
                    </span>
                    <form action={forgetSprayDose}>
                      <input type="hidden" name="lang" value={lang} />
                      <input type="hidden" name="product_key" value={r.product_key} />
                      <button type="submit" className="text-label-sm text-error underline">Forget</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        }
      />
    </Stack>
  );
}
