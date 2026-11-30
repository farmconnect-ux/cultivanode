import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decideRecommendation, recordRecommendationOutcome } from "@/actions/intelligence";
import { PageHeader } from "@/components/ds/page-header";
import { ActionButton, ActionDialog } from "@/components/live/action-form";
import { Chip, Facts, Pill, Section, Split, Stack } from "@/components/live/kit";
import { hasLocale } from "@/i18n/config";
import { UUID } from "@/lib/account/act";
import { requireAccount } from "@/lib/account/session";
import { ago, label } from "@/lib/format";
import { KIND_LABEL, KIND_TONE, toRecommendationView, type RecommendationRow } from "@/lib/intelligence";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Advice detail" };

type Full = RecommendationRow & { source: string; provider: string | null; model_id: string | null; prompt_version: string | null; execution_outcome: string | null; decided_at: string | null };
type DecisionRow = { id: string; decision: string; reason: string | null; via: string; decided_at: string };
type OutcomeRow = { id: string; observed_outcome: string; rating: string | null; recorded_at: string };

export default async function Page({ params }: PageProps<"/[lang]/account/intelligence/[id]">) {
  const { lang, id } = await params;
  if (!hasLocale(lang) || !UUID.test(id)) notFound();
  await requireAccount(lang);
  const db = (await createClient()) as unknown as SupabaseClient;
  const [{ data: row }, { data: decisions }, { data: outcomes }] = await Promise.all([
    db.from("fie_recommendations")
      .select("id, kind, title, summary, status, sufficiency, evidence_refs, created_at, expires_at, source, provider, model_id, prompt_version, execution_outcome, decided_at")
      .eq("id", id).maybeSingle(),
    db.from("fie_recommendation_decisions").select("id, decision, reason, via, decided_at").eq("recommendation_id", id).order("decided_at", { ascending: false }),
    db.from("fie_recommendation_outcomes").select("id, observed_outcome, rating, recorded_at").eq("recommendation_id", id).order("recorded_at", { ascending: false }),
  ]);
  const full = row as Full | null;
  const r = full ? toRecommendationView(full) : null;
  if (!full || !r) notFound();
  const canRecordOutcome = r.status === "accepted" || r.status === "modified";

  return (
    <Stack>
      <PageHeader
        eyebrow={<Chip icon="neurology"><Link href={`/${lang}/account/intelligence`} className="hover:underline">Farm intelligence</Link></Chip>}
        title={r.title}
        description={`${KIND_LABEL[r.kind]} from the ${full.source === "monitor" ? "farm monitors" : "farm assistant"}, ${ago(r.createdAt)}.`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={KIND_TONE[r.kind]}>{KIND_LABEL[r.kind]}</Pill>
        <Pill tone={r.status === "accepted" ? "positive" : r.status === "rejected" ? "critical" : "neutral"}>{label(r.status)}</Pill>
        {r.degraded && <Pill tone="caution" icon="warning">Limited farm data</Pill>}
        {r.canDecide && (
          <>
            <ActionButton action={decideRecommendation} hidden={{ lang, id: r.id, decision: "accepted" }} label="Accept" icon="check" tone="secondary" />
            <ActionButton action={decideRecommendation} hidden={{ lang, id: r.id, decision: "rejected" }} label="Reject" icon="close" />
            <ActionDialog title="Change this advice" trigger="Change" icon="edit" tone="ghost" action={decideRecommendation}
              hidden={{ lang, id: r.id, decision: "modified" }}
              fields={[{ name: "reason", label: "What will you do instead?", type: "textarea", required: true, wide: true }]} />
          </>
        )}
        {canRecordOutcome && (
          <ActionDialog title="What happened?" trigger="Record outcome" icon="edit_note" tone="secondary" action={recordRecommendationOutcome}
            hidden={{ lang, id: r.id }}
            fields={[
              { name: "observed_outcome", label: "What did you see on the farm?", type: "textarea", required: true, wide: true },
              { name: "rating", label: "Compared with before", type: "select", options: [
                { value: "better", label: "Better" }, { value: "same", label: "Same" }, { value: "worse", label: "Worse" }, { value: "unknown", label: "Not sure yet" },
              ] },
            ]} />
        )}
      </div>
      <Split
        wide={
          <>
            <Section title="The advice" icon="description">
              <p className="whitespace-pre-line text-body-md text-on-surface">{r.summary}</p>
            </Section>
            <Section title="What it is based on" icon="dataset">
              <ul className="flex flex-col divide-y divide-outline-variant/30 text-body-sm">
                {r.evidence.map((e) => (
                  <li key={`${e.source}:${e.recordId}`} className="flex justify-between gap-3 py-2">
                    <span className="text-on-surface">{label(e.source)}</span>
                    <span className="text-on-surface-variant">{e.observedAt ? ago(e.observedAt) : "no date"}</span>
                  </li>
                ))}
                {!r.evidence.length && <li className="py-4 text-on-surface-variant">No farm records were used. Treat this as general guidance.</li>}
              </ul>
            </Section>
            <Section title="What was missing" icon="help">
              <ul className="list-disc pl-5 text-body-sm text-on-surface-variant">
                {r.missing.map((m) => <li key={m}>{m}</li>)}
              </ul>
              {!r.missing.length && <p className="text-body-sm text-on-surface-variant">Nothing was reported missing.</p>}
            </Section>
          </>
        }
        side={
          <>
            <Section title="History" icon="history">
              <ul className="flex flex-col gap-2 text-body-sm">
                {((decisions ?? []) as DecisionRow[]).map((d) => (
                  <li key={d.id}>
                    <span className="font-label-md text-on-surface">{label(d.decision)}</span>
                    <span className="text-on-surface-variant"> · {ago(d.decided_at)}{d.via === "answer_feedback" ? " · from answer feedback" : ""}</span>
                    {d.reason && <p className="text-on-surface-variant">{d.reason}</p>}
                  </li>
                ))}
                {((outcomes ?? []) as OutcomeRow[]).map((o) => (
                  <li key={o.id}>
                    <span className="font-label-md text-on-surface">Outcome{o.rating ? `: ${label(o.rating)}` : ""}</span>
                    <span className="text-on-surface-variant"> · {ago(o.recorded_at)}</span>
                    <p className="text-on-surface-variant">{o.observed_outcome}</p>
                  </li>
                ))}
                {!decisions?.length && !outcomes?.length && <li className="text-on-surface-variant">No decision yet.</li>}
              </ul>
            </Section>
            <Section title="Where it came from" icon="info">
              <Facts items={[
                ["Source", label(full.source)],
                ["Model", full.model_id ?? "—"],
                ["Prompt version", full.prompt_version ?? "—"],
                ["Run", label(full.execution_outcome)],
                ["Expires", r.expiresAt ? new Date(r.expiresAt).toLocaleDateString("en-NG") : "—"],
              ]} />
            </Section>
          </>
        }
      />
    </Stack>
  );
}
