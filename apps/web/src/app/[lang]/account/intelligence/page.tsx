import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { approveAction, rejectAction } from "@/actions/fie-actions";
import { decideRecommendation, respondToIntelligenceEvent } from "@/actions/intelligence";
import { PageHeader } from "@/components/ds/page-header";
import { ActionButton, ActionDialog } from "@/components/live/action-form";
import { Chip, KpiGrid, Pill, Section, Split, Stack, StartHere } from "@/components/live/kit";
import { MetricCard } from "@/components/live/metric-card";
import { hasLocale } from "@/i18n/config";
import { loadFarmScope } from "@/lib/account/scope";
import { requireAccount } from "@/lib/account/session";
import { ago, label, naira } from "@/lib/format";
import { DRAFT_ONLY_ACTIONS, proposalTitle, type ProposalRow } from "@/lib/fie-actions";
import { KIND_LABEL, KIND_TONE, SEVERITY_TONE, evidenceFacts, monitorLabel, toRecommendationView, type RecommendationRow } from "@/lib/intelligence";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Farm intelligence" };

type EventRow = { id: string; monitor_key: string; severity: string; status: string; evidence: unknown; detected_at: string; farmer_response: string | null };

export default async function Page({ params }: PageProps<"/[lang]/account/intelligence">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const account = await requireAccount(lang);
  const scope = await loadFarmScope(account);
  // fie_* tables are not in the generated types yet.
  const db = (await createClient()) as unknown as SupabaseClient;
  const ids = scope.farmIds.length ? scope.farmIds : ["00000000-0000-0000-0000-000000000000"];
  const [{ data: recRows }, { data: eventRows }, { data: proposalRows }] = await Promise.all([
    db.from("fie_recommendations")
      .select("id, kind, title, summary, status, sufficiency, evidence_refs, created_at, expires_at")
      .in("farm_id", ids).order("created_at", { ascending: false }).limit(50),
    db.from("fie_intelligence_events")
      .select("id, monitor_key, severity, status, evidence, detected_at, farmer_response")
      .in("farm_id", ids).eq("status", "open").order("detected_at", { ascending: false }).limit(50),
    db.from("fie_action_proposals")
      .select("id, farm_id, recommendation_id, action_type, payload, status, created_at, expires_at, decision_reason, proposed_via")
      .in("farm_id", ids).eq("status", "proposed").gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false }).limit(20),
  ]);
  const pending = (proposalRows ?? []) as ProposalRow[];
  const now = new Date();
  const recs = ((recRows ?? []) as RecommendationRow[]).map((r) => toRecommendationView(r, now)).filter((r) => r !== null);
  const open = recs.filter((r) => r.canDecide);
  const decided = recs.filter((r) => !r.canDecide);
  const events = (eventRows ?? []) as EventRow[];

  return (
    <Stack>
      <PageHeader
        eyebrow={<Chip icon="neurology">Alerts and advice from your farm records</Chip>}
        title="Farm intelligence"
        description="Everything the farm assistant and the farm monitors have raised, with the records each one is based on. Accept, reject or change advice, then say what happened."
      />
      {!scope.farms.length && <StartHere title="Register a farm to get alerts and advice" />}
      <KpiGrid>
        <MetricCard label="Open alerts" value={events.length} icon="notification_important" foot={`${events.filter((e) => e.severity === "urgent").length} urgent`} />
        <MetricCard label="Advice to decide" value={open.length} icon="task_alt" foot="Open recommendations" />
        <MetricCard label="Decided" value={decided.filter((r) => ["accepted", "modified", "rejected"].includes(r.status)).length} icon="fact_check" foot="Accepted, changed or rejected" />
        <MetricCard label="Assistant" value="Ask" icon="forum" href={`/${lang}/account/assistant`} foot="Ask a question about your farm" />
      </KpiGrid>
      <Split
        wide={
          <>
            {pending.length > 0 && (
              <Section title="Actions waiting for approval" icon="pending_actions"
                action={<Link href={`/${lang}/account/intelligence/autonomy`} className="text-label-md underline">Autonomy settings</Link>}>
                <ul className="flex flex-col divide-y divide-outline-variant/30 text-body-sm">
                  {pending.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="min-w-0">
                        {p.recommendation_id ? (
                          <Link href={`/${lang}/account/intelligence/${p.recommendation_id}`} className="text-on-surface hover:underline">{proposalTitle(p)}</Link>
                        ) : (
                          <span className="text-on-surface">{proposalTitle(p)}</span>
                        )}
                        <span className="text-on-surface-variant">{p.payload?.due_date ? ` · due ${p.payload.due_date}` : ""}</span>
                        {p.action_type === "prepare_replenishment_list" && p.payload?.items && (
                          <span className="mt-1 flex flex-col gap-0.5 text-on-surface-variant">
                            <Pill tone="neutral" icon="shopping_cart">Draft only, nothing is ordered</Pill>
                            {p.payload.items.slice(0, 6).map((it) => (
                              <span key={it.inventory_id}>
                                {it.item_name}: {it.to_reorder_level} {it.unit} back to your reorder level
                                {it.estimated_cost_kobo != null ? ` (about ${naira(it.estimated_cost_kobo)} at your last price)` : ""}
                              </span>
                            ))}
                            {p.payload.items.length > 6 && <span>and {p.payload.items.length - 6} more on the inventory page</span>}
                          </span>
                        )}
                        {p.proposed_via === "system" && (
                          <span className="mt-1 flex flex-wrap items-center gap-2">
                            <Pill tone="neutral" icon="edit_note">Drafted from a farm alert</Pill>
                            {p.payload?.description && <span className="text-on-surface-variant">{p.payload.description}</span>}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2">
                        {DRAFT_ONLY_ACTIONS.has(p.action_type) ? (
                          <ActionButton action={rejectAction} hidden={{ lang, id: p.id, recommendation_id: "" }} label="Dismiss" icon="close" />
                        ) : (
                          <>
                            <ActionButton action={approveAction} hidden={{ lang, id: p.id, recommendation_id: p.recommendation_id ?? "" }} label="Approve" icon="check" tone="secondary" />
                            <ActionButton action={rejectAction} hidden={{ lang, id: p.id, recommendation_id: p.recommendation_id ?? "" }} label="Reject" icon="close" />
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            <Section title="Advice to decide" icon="task_alt">
              <ul className="flex flex-col divide-y divide-outline-variant/30">
                {open.map((r) => (
                  <li key={r.id} className="flex flex-col gap-2 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill tone={KIND_TONE[r.kind]}>{KIND_LABEL[r.kind]}</Pill>
                      <span className="text-body-sm text-on-surface-variant">{ago(r.createdAt)}</span>
                      {r.degraded && <Pill tone="caution" icon="warning">Limited farm data</Pill>}
                    </div>
                    <Link href={`/${lang}/account/intelligence/${r.id}`} className="font-label-lg text-label-lg text-on-surface hover:underline">{r.title}</Link>
                    <p className="line-clamp-3 text-body-sm text-on-surface-variant">{r.summary}</p>
                    <p className="text-body-sm text-on-surface-variant">
                      Based on {r.evidence.length} farm record{r.evidence.length === 1 ? "" : "s"}
                      {r.missing.length ? `. ${r.missing.length} fact${r.missing.length === 1 ? "" : "s"} missing.` : "."}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <ActionButton action={decideRecommendation} hidden={{ lang, id: r.id, decision: "accepted" }} label="Accept" icon="check" tone="secondary" />
                      <ActionButton action={decideRecommendation} hidden={{ lang, id: r.id, decision: "rejected" }} label="Reject" icon="close" />
                      <ActionDialog
                        title="Change this advice"
                        trigger="Change"
                        icon="edit"
                        tone="ghost"
                        action={decideRecommendation}
                        hidden={{ lang, id: r.id, decision: "modified" }}
                        fields={[{ name: "reason", label: "What will you do instead?", type: "textarea", required: true, wide: true }]}
                      />
                    </div>
                  </li>
                ))}
                {!open.length && <li className="py-6 text-center text-body-sm text-on-surface-variant">No advice waiting. Answers from the farm assistant appear here.</li>}
              </ul>
            </Section>
            <Section title="Earlier advice" icon="history">
              <ul className="flex flex-col divide-y divide-outline-variant/30">
                {decided.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <Link href={`/${lang}/account/intelligence/${r.id}`} className="font-label-lg text-label-lg text-on-surface hover:underline">{r.title}</Link>
                      <p className="text-body-sm text-on-surface-variant">{KIND_LABEL[r.kind]} · {ago(r.createdAt)}</p>
                    </div>
                    <Pill tone={r.status === "accepted" ? "positive" : r.status === "rejected" ? "critical" : "neutral"}>{label(r.status)}</Pill>
                  </li>
                ))}
                {!decided.length && <li className="py-6 text-center text-body-sm text-on-surface-variant">Nothing decided yet.</li>}
              </ul>
            </Section>
          </>
        }
        side={
          <Section title="Open alerts" icon="notification_important">
            <ul className="flex flex-col divide-y divide-outline-variant/30">
              {events.map((e) => (
                <li key={e.id} className="flex flex-col gap-1.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <Pill tone={SEVERITY_TONE[e.severity] ?? "neutral"}>{label(e.severity)}</Pill>
                    <span className="text-body-sm text-on-surface-variant">{ago(e.detected_at)}</span>
                  </div>
                  <p className="font-label-lg text-label-lg text-on-surface">{monitorLabel(e.monitor_key)}</p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-body-sm text-on-surface-variant">
                    {evidenceFacts(e.evidence, 4).map(([k, v]) => (
                      <div key={k} className="contents"><dt>{k}</dt><dd className="truncate text-on-surface">{v}</dd></div>
                    ))}
                  </dl>
                  <div className="flex flex-wrap gap-1">
                    <ActionButton action={respondToIntelligenceEvent} hidden={{ lang, id: e.id, response: "done" }} label="Done" icon="check" />
                    {!e.farmer_response && <ActionButton action={respondToIntelligenceEvent} hidden={{ lang, id: e.id, response: "useful" }} label="Useful" icon="thumb_up" />}
                    {!e.farmer_response && <ActionButton action={respondToIntelligenceEvent} hidden={{ lang, id: e.id, response: "not_useful" }} label="Not useful" icon="close" />}
                  </div>
                </li>
              ))}
              {!events.length && <li className="py-6 text-center text-body-sm text-on-surface-variant">No open alerts.</li>}
            </ul>
          </Section>
        }
      />
    </Stack>
  );
}
