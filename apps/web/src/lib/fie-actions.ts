import type { Tone } from "@/components/live/kit";

/** PR-11: shared labels for action proposals and autonomy levels (blueprint Engine 7). */
export const ACTION_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const AUTONOMY_LEVELS = ["1", "2", "3", "4"] as const;

export const LEVEL_LABEL: Record<number, string> = {
  1: "Level 1: tell me only",
  2: "Level 2: prepare drafts only",
  3: "Level 3: do it when I approve",
  4: "Level 4: do it automatically within limits",
};

export const PROPOSAL_STATUS_TONE: Record<string, Tone> = {
  proposed: "info",
  executed: "positive",
  rejected: "critical",
  expired: "neutral",
  failed: "critical",
  undone: "neutral",
};

export type ProposalRow = {
  id: string;
  farm_id: string;
  recommendation_id: string | null;
  action_type: string;
  payload: { title?: string; description?: string | null; due_date?: string; priority?: string } | null;
  status: string;
  created_at: string;
  expires_at: string;
  decision_reason: string | null;
  /** PR-16: "system" when a farm monitor drafted it from an alert; it always needs a person to approve. */
  proposed_via?: "user" | "system";
};

export type ActionTypeRow = { action_type: string; label: string; risk_tier: string; ceiling_level: number; executable: boolean; note: string | null };
export type PolicyRow = { farm_id: string; action_type: string; max_level: number; frequency_cap: number | null; spend_cap_kobo: number | null };

/** The level an action may run at: the farm policy (default Level 2), never above the action's ceiling. */
export function allowedLevel(type: Pick<ActionTypeRow, "ceiling_level">, policy?: Pick<PolicyRow, "max_level"> | null): number {
  return Math.min(policy?.max_level ?? 2, type.ceiling_level);
}

export function proposalTitle(p: Pick<ProposalRow, "action_type" | "payload">): string {
  if (p.action_type === "create_farm_task") return `Task: ${p.payload?.title ?? "untitled"}`;
  return p.action_type.replace(/_/g, " ");
}
