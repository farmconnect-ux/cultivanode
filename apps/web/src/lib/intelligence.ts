// PR-9 (blueprint BP-2 / Engine 5): shapes recommendation and alert rows for the intelligence feed.
// Pure functions so the feed, the detail page and the tests share one reading of the stored row.
import type { Tone } from "@/components/live/kit";

export const RECOMMENDATION_KINDS = ["information", "risk", "recommendation"] as const;
export type RecommendationKind = (typeof RECOMMENDATION_KINDS)[number];
export const DECISIONS = ["accepted", "rejected", "modified"] as const;
export type Decision = (typeof DECISIONS)[number];
export const OUTCOME_RATINGS = ["better", "same", "worse", "unknown"] as const;

export type EvidenceRef = { source: string; recordId: string; observedAt: string | null };

export type RecommendationRow = {
  id: string;
  kind: string;
  title: string;
  summary: string;
  status: string;
  sufficiency: unknown;
  evidence_refs: unknown;
  created_at: string;
  expires_at: string | null;
};

export type RecommendationView = {
  id: string;
  kind: RecommendationKind;
  title: string;
  summary: string;
  status: string;
  expired: boolean;
  canDecide: boolean;
  evidence: EvidenceRef[];
  missing: string[];
  degraded: boolean;
  createdAt: string;
  expiresAt: string | null;
};

export const KIND_LABEL: Record<RecommendationKind, string> = {
  information: "Information",
  risk: "Risk",
  recommendation: "Recommendation",
};

export const KIND_TONE: Record<RecommendationKind, Tone> = {
  information: "info",
  risk: "caution",
  recommendation: "positive",
};

export const SEVERITY_TONE: Record<string, Tone> = { info: "info", warning: "caution", urgent: "critical" };

export function evidenceRefs(raw: unknown): EvidenceRef[] {
  if (!Array.isArray(raw)) return [];
  const out: EvidenceRef[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.source !== "string" || typeof o.record_id !== "string") continue;
    out.push({ source: o.source, recordId: o.record_id, observedAt: typeof o.observed_at === "string" ? o.observed_at : null });
  }
  return out;
}

export function missingInformation(sufficiency: unknown): string[] {
  if (!sufficiency || typeof sufficiency !== "object") return [];
  const m = (sufficiency as Record<string, unknown>).missingInformation;
  if (!Array.isArray(m)) return [];
  return m.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 20);
}

export function toRecommendationView(row: RecommendationRow, now: Date = new Date()): RecommendationView | null {
  if (!(RECOMMENDATION_KINDS as readonly string[]).includes(row.kind)) return null;
  const expired = row.status === "expired" || (!!row.expires_at && new Date(row.expires_at).getTime() <= now.getTime());
  const s = row.sufficiency && typeof row.sufficiency === "object" ? (row.sufficiency as Record<string, unknown>) : {};
  return {
    id: row.id,
    kind: row.kind as RecommendationKind,
    title: row.title,
    summary: row.summary,
    status: expired && row.status === "open" ? "expired" : row.status,
    expired,
    canDecide: row.status === "open" && !expired,
    evidence: evidenceRefs(row.evidence_refs),
    missing: missingInformation(row.sufficiency),
    degraded: s.degradedGrounding === true,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

/** Monitor keys are stable snake_case ids; the feed shows them as a short phrase. */
export function monitorLabel(key: string): string {
  const s = key.replace(/_/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "Farm alert";
}

/** The facts an alert was raised on, as label/value pairs, skipping nested objects. */
export function evidenceFacts(evidence: unknown, limit = 8): [string, string][] {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) return [];
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(evidence as Record<string, unknown>)) {
    if (v === null || typeof v === "object") continue;
    out.push([monitorLabel(k), String(v)]);
    if (out.length >= limit) break;
  }
  return out;
}
