import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { setAutonomyPolicy } from "@/actions/fie-actions";
import { PageHeader } from "@/components/ds/page-header";
import { ActionDialog } from "@/components/live/action-form";
import { Chip, Pill, Section, Stack, StartHere } from "@/components/live/kit";
import { hasLocale } from "@/i18n/config";
import { loadFarmScope } from "@/lib/account/scope";
import { requireAccount } from "@/lib/account/session";
import { LEVEL_LABEL, allowedLevel, type ActionTypeRow, type PolicyRow } from "@/lib/fie-actions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Autonomy settings" };

export default async function Page({ params }: PageProps<"/[lang]/account/intelligence/autonomy">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const account = await requireAccount(lang);
  const scope = await loadFarmScope(account);
  // fie_* tables are not in the generated types yet.
  const db = (await createClient()) as unknown as SupabaseClient;
  const ids = scope.farmIds.length ? scope.farmIds : ["00000000-0000-0000-0000-000000000000"];
  const [{ data: typeRows }, { data: policyRows }] = await Promise.all([
    db.from("fie_action_types").select("action_type, label, risk_tier, ceiling_level, executable, draftable, note").order("ceiling_level", { ascending: false }),
    db.from("fie_autonomy_policies").select("farm_id, action_type, max_level, frequency_cap, spend_cap_kobo").in("farm_id", ids),
  ]);
  const types = (typeRows ?? []) as ActionTypeRow[];
  const policies = (policyRows ?? []) as PolicyRow[];

  return (
    <Stack>
      <PageHeader
        eyebrow={<Chip icon="tune"><Link href={`/${lang}/account/intelligence`} className="hover:underline">Farm intelligence</Link></Chip>}
        title="Autonomy settings"
        description="Advice is never permission. Choose, for each farm and action, how far CultivaNode may go. Every farm starts at Level 2: drafts only. Only the farm owner or a farm manager can change this, and every change is recorded."
      />
      {!scope.farms.length && <StartHere title="Register a farm to set its autonomy" />}
      {scope.farms.map((farm) => (
        <Section key={farm.id} title={farm.name} icon="agriculture">
          <ul className="flex flex-col divide-y divide-outline-variant/30 text-body-sm">
            {types.map((t) => {
              const policy = policies.find((p) => p.farm_id === farm.id && p.action_type === t.action_type);
              const level = allowedLevel(t, policy);
              const options = [1, 2, 3, 4].filter((l) => l <= t.ceiling_level).map((l) => ({ value: String(l), label: LEVEL_LABEL[l]! }));
              return (
                <li key={t.action_type} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <span className="text-on-surface">{t.label}</span>
                    <span className="block text-on-surface-variant">
                      {LEVEL_LABEL[level]}
                      {policy?.frequency_cap != null ? ` · at most ${policy.frequency_cap} a week` : ""}
                      {` · highest allowed: Level ${t.ceiling_level}`}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Pill tone={t.risk_tier === "high" ? "critical" : t.risk_tier === "medium" ? "caution" : "neutral"}>{t.risk_tier} risk</Pill>
                    {t.executable || t.draftable ? (
                      <ActionDialog title={`${t.label} on ${farm.name}`} trigger="Change" icon="tune" tone="ghost" action={setAutonomyPolicy}
                        hidden={{ lang, farm_id: farm.id, action_type: t.action_type }}
                        fields={[
                          { name: "max_level", label: "Level", type: "select", required: true, defaultValue: String(level), options, wide: true },
                          { name: "frequency_cap", label: "Most per week (optional)", type: "number", min: 0, max: 1000, step: "1",
                            defaultValue: policy?.frequency_cap ?? "", hint: "Leave empty for no weekly limit." },
                        ]} />
                    ) : (
                      <Pill tone="neutral">Not available yet</Pill>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      ))}
    </Stack>
  );
}
