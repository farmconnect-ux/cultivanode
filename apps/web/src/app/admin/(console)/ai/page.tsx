import type { Metadata } from "next";
import { ASSISTANT_PROMPT_KEY, ASSISTANT_PROMPT_VERSION } from "@cultivanode/shared";
import { registerAssistantPrompt, setAiModelPrice } from "@/actions/admin-ai";
import { AdminForm } from "@/components/admin/admin-form";
import { MetricCard } from "@/components/live/metric-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { Alert } from "@/components/ui";
import { ASSISTANT_PROMPT_SHA256 } from "@/lib/ai-prompt-registry";
import { when } from "@/lib/admin/labels";
import { can, requireStaff } from "@/lib/admin/staff";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "AI governance" };

type OutcomeRow = { provider: string; execution_outcome: string; prompt_version: string; linked: boolean; events: number };
type FeedbackRow = { created_at: string; outcome: string; note: string | null; provider: string; model_id: string; execution_outcome: string; prompt_version: string };
type PromptRow = { prompt_key: string; version: string; content_sha256: string; created_at: string; validated: boolean; active: boolean };
type Overview = {
  window_days: number;
  outcomes: OutcomeRow[];
  feedback: { accepted: number; rejected: number; modified: number };
  recent_feedback: FeedbackRow[];
  prompt_versions: PromptRow[];
};

type UsageModelRow = { provider: string; model_id: string; surface: string; runs: number; input_tokens: number; output_tokens: number; cost_usd: number | null; has_unpriced: boolean };
type PriceRow = { provider: string; model_id: string; input_usd_per_million: number; output_usd_per_million: number; effective_from: string };
type Usage = {
  totals: { runs: number; input_tokens: number; output_tokens: number; cost_usd: number | null; unpriced_runs: number };
  by_model: UsageModelRow[];
  prices: PriceRow[];
};

const WINDOW_DAYS = 30;
const fmt = (n: number) => new Intl.NumberFormat("en-NG").format(n);
const usd = (n: number | null) => (n == null ? "No price set" : `$${Number(n).toFixed(4)}`);
const field = "rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-md";

export default async function AiGovernancePage() {
  const staff = await requireStaff();
  if (!staff) return null;
  if (!can(staff, "ai.manage") && !can(staff, "audit.read")) {
    return <Alert tone="danger">You need the ai.manage or audit.read permission to open this page.</Alert>;
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_ai_governance_overview", { p_days: WINDOW_DAYS });
  if (error || !data) return <Alert tone="danger">Could not load the AI governance summary. Refresh to try again.</Alert>;
  const o = data as unknown as Overview;
  const { data: usageData } = await supabase.rpc("admin_ai_usage_summary", { p_days: WINDOW_DAYS });
  const usage = (usageData ?? null) as unknown as Usage | null;

  const total = o.outcomes.reduce((n, r) => n + r.events, 0);
  const count = (outcome: string) => o.outcomes.filter((r) => r.execution_outcome === outcome).reduce((n, r) => n + r.events, 0);
  const linked = o.outcomes.filter((r) => r.linked).reduce((n, r) => n + r.events, 0);
  const feedbackTotal = o.feedback.accepted + o.feedback.rejected + o.feedback.modified;

  const registered = o.prompt_versions.find((p) => p.prompt_key === ASSISTANT_PROMPT_KEY && p.version === ASSISTANT_PROMPT_VERSION);
  const promptState = !registered
    ? { tone: "warning" as const, text: `${ASSISTANT_PROMPT_VERSION} is not registered yet, so assistant audit rows record only the version label.` }
    : registered.content_sha256 === ASSISTANT_PROMPT_SHA256
      ? { tone: "success" as const, text: `${ASSISTANT_PROMPT_VERSION} is registered and matches the running code. New audit rows link to it.` }
      : { tone: "danger" as const, text: `The registered ${ASSISTANT_PROMPT_VERSION} text differs from the running code, so audit rows are not linked. Bump the prompt version in code and register the new one.` };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-extrabold text-leaf-800">AI governance</h1>
        <p className="mt-1 max-w-3xl text-muted">
          What the farm assistant and photo diagnosis did over the last {o.window_days} days, what farmers said about the answers, and which prompt versions are registered. Counts come from the append-only AI audit trail. No farmer or farm is identified here.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label={`AI runs · ${o.window_days}d`} value={total} icon="smart_toy" foot={`${count("completed")} completed by the first provider`} />
        <MetricCard label="Fallback" value={count("fallback")} icon="alt_route" iconTone="bg-surface-container-high text-primary" foot="A later provider or the rule engine answered" />
        <MetricCard label="Blocked or failed" value={count("blocked") + count("failed")} icon="block" iconTone="bg-tertiary-fixed/50 text-tertiary-container" foot={`${count("blocked")} blocked by a guardrail, ${count("failed")} failed`} />
        <MetricCard label="Farmer feedback" value={feedbackTotal} icon="reviews" iconTone="bg-primary-fixed/60 text-on-primary-fixed-variant" foot={`${o.feedback.accepted} accepted, ${o.feedback.rejected} rejected, ${o.feedback.modified} changed`} />
      </div>

      <section className="flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-6 shadow-sm">
        <h2 className="font-headline-md text-headline-md text-on-surface">Assistant prompt version</h2>
        <Alert tone={promptState.tone}>{promptState.text}</Alert>
        <p className="text-body-sm text-on-surface-variant">
          {linked} of {total} runs in this window are linked to a registered prompt version. Code hash: <span className="font-mono">{ASSISTANT_PROMPT_SHA256.slice(0, 16)}…</span>
        </p>
        {!registered && can(staff, "ai.manage") && (
          <AdminForm action={registerAssistantPrompt} buttons={[{ label: `Register ${ASSISTANT_PROMPT_VERSION}` }]}>
            <p className="text-body-sm text-on-surface-variant">Registers the exact text the code runs. The text cannot be edited afterwards; a change needs a new version.</p>
          </AdminForm>
        )}
        {o.prompt_versions.length > 0 && (
          <div className="-mx-6">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-6">Prompt</TableHead>
                  <TableHead>Version</TableHead>
                  <TableHead>Registered</TableHead>
                  <TableHead>Validated</TableHead>
                  <TableHead className="pr-6">Active</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.prompt_versions.map((p) => (
                  <TableRow key={`${p.prompt_key}:${p.version}`}>
                    <TableCell className="pl-6 font-mono text-label-sm">{p.prompt_key}</TableCell>
                    <TableCell>{p.version}</TableCell>
                    <TableCell className="whitespace-nowrap">{when(p.created_at)}</TableCell>
                    <TableCell>{p.validated ? "Yes" : "No"}</TableCell>
                    <TableCell className="pr-6">{p.active ? "Yes" : "No"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-6 shadow-sm">
        <h2 className="font-headline-md text-headline-md text-on-surface">Usage and cost</h2>
        {!usage ? (
          <Alert tone="warning">Could not load token usage. Refresh to try again.</Alert>
        ) : (
          <>
            <p className="text-body-sm text-on-surface-variant">
              {fmt(usage.totals.runs)} metered runs used {fmt(usage.totals.input_tokens)} input and {fmt(usage.totals.output_tokens)} output tokens in the last {o.window_days} days.
              {" "}Estimated cost: {usd(usage.totals.cost_usd)}
              {usage.totals.unpriced_runs > 0 ? ` (${fmt(usage.totals.unpriced_runs)} runs are on a model with no price yet, so they are not in the total).` : "."}
              {" "}Costs use the price entered below that was in force when each run happened.
            </p>
            {usage.by_model.length > 0 && (
              <div className="-mx-6">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-6">Model</TableHead>
                      <TableHead>Surface</TableHead>
                      <TableHead className="text-right">Runs</TableHead>
                      <TableHead className="text-right">Input tokens</TableHead>
                      <TableHead className="text-right">Output tokens</TableHead>
                      <TableHead className="pr-6 text-right">Estimated cost</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {usage.by_model.map((m) => (
                      <TableRow key={`${m.provider}:${m.model_id}:${m.surface}`}>
                        <TableCell className="pl-6">{m.provider} <span className="font-mono text-label-sm text-on-surface-variant">{m.model_id}</span></TableCell>
                        <TableCell>{m.surface}</TableCell>
                        <TableCell className="text-right">{fmt(m.runs)}</TableCell>
                        <TableCell className="text-right">{fmt(m.input_tokens)}</TableCell>
                        <TableCell className="text-right">{fmt(m.output_tokens)}</TableCell>
                        <TableCell className="pr-6 text-right">{m.provider === "rule-engine" ? "Free" : usd(m.cost_usd)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {usage.prices.length > 0 && (
              <p className="text-body-sm text-on-surface-variant">
                Prices in use (US$ per million tokens, input / output):{" "}
                {usage.prices.map((p) => `${p.model_id} ${p.input_usd_per_million} / ${p.output_usd_per_million}`).join("; ")}
              </p>
            )}
            {can(staff, "ai.manage") && (
              <AdminForm action={setAiModelPrice} buttons={[{ label: "Save price" }]}>
                <p className="text-body-sm text-on-surface-variant">Enter the price from the provider&apos;s own price list. Nothing is filled in for you.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <select name="provider" className={field} aria-label="Provider" defaultValue="gemini">
                    <option value="gemini">Gemini</option>
                    <option value="claude">Claude</option>
                    <option value="openai">OpenAI</option>
                  </select>
                  <input name="model_id" className={field} placeholder="Model id" aria-label="Model id" maxLength={128} required />
                  <input name="input_price" type="number" step="0.0001" min="0" max="10000" className={field} placeholder="Input $/M" aria-label="Input price per million tokens" required />
                  <input name="output_price" type="number" step="0.0001" min="0" max="10000" className={field} placeholder="Output $/M" aria-label="Output price per million tokens" required />
                </div>
              </AdminForm>
            )}
          </>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-6 shadow-sm">
        <h2 className="font-headline-md text-headline-md text-on-surface">Outcomes by provider</h2>
        {o.outcomes.length === 0 ? (
          <p className="text-body-sm text-on-surface-variant">No AI runs in this window.</p>
        ) : (
          <div className="-mx-6">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-6">Provider</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>Prompt</TableHead>
                  <TableHead>Linked</TableHead>
                  <TableHead className="pr-6 text-right">Runs</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.outcomes.map((r) => (
                  <TableRow key={`${r.provider}:${r.execution_outcome}:${r.prompt_version}:${r.linked}`}>
                    <TableCell className="pl-6">{r.provider}</TableCell>
                    <TableCell>{r.execution_outcome}</TableCell>
                    <TableCell className="font-mono text-label-sm">{r.prompt_version}</TableCell>
                    <TableCell>{r.linked ? "Yes" : "No"}</TableCell>
                    <TableCell className="pr-6 text-right">{r.events}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-6 shadow-sm">
        <h2 className="font-headline-md text-headline-md text-on-surface">Latest farmer feedback</h2>
        {o.recent_feedback.length === 0 ? (
          <p className="text-body-sm text-on-surface-variant">No feedback in this window.</p>
        ) : (
          <div className="-mx-6">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-6">When</TableHead>
                  <TableHead>Feedback</TableHead>
                  <TableHead>Answered by</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead className="pr-6">Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.recent_feedback.map((f, i) => (
                  <TableRow key={`${f.created_at}:${i}`} className="align-top">
                    <TableCell className="whitespace-nowrap pl-6">{when(f.created_at)}</TableCell>
                    <TableCell className="font-semibold">{f.outcome}</TableCell>
                    <TableCell>{f.provider} <span className="text-on-surface-variant">({f.model_id})</span></TableCell>
                    <TableCell>{f.execution_outcome}</TableCell>
                    <TableCell className="max-w-md pr-6">{f.note ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
