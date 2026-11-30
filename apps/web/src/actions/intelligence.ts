"use server";
// PR-9: the farmer decides on a recommendation, records what happened, or answers an alert from the
// intelligence feed. Each call is an RPC that checks farm access itself.
import type { FormResult } from "@/components/live/action-form";
import { actor, dbFail, fail, id, ok, oneOf, optText, refreshPages } from "@/lib/account/act";
import { DECISIONS, OUTCOME_RATINGS } from "@/lib/intelligence";

type R = Promise<FormResult>;

/** The RPCs raise 22023/P0002 with a sentence written for the farmer; pass those through. */
function rpcFail(error: { code?: string; message?: string } | null, op: string): FormResult {
  if ((error?.code === "22023" || error?.code === "P0002") && error.message && error.message.length <= 200) return fail(error.message);
  return dbFail(error, op);
}

export async function decideRecommendation(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const recId = id(form, "id");
  const decision = oneOf(form, "decision", DECISIONS);
  if (!recId || !decision) return fail("Choose accept, reject or change.");
  const reason = optText(form, "reason", 1000);
  if (decision === "modified" && !reason) return fail("Say what you changed.");
  const { error } = await supabase.rpc("decide_fie_recommendation", {
    p_recommendation_id: recId,
    p_decision: decision,
    ...(reason ? { p_reason: reason } : {}),
  });
  if (error) return rpcFail(error, "decide_recommendation");
  refreshPages("/intelligence", `/intelligence/${recId}`, "/");
  return ok(decision === "accepted" ? "Accepted." : decision === "rejected" ? "Rejected." : "Saved with your change.");
}

export async function recordRecommendationOutcome(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const recId = id(form, "id");
  const observed = optText(form, "observed_outcome", 2000);
  if (!recId || !observed) return fail("Say what happened.");
  const rating = oneOf(form, "rating", OUTCOME_RATINGS);
  const { error } = await supabase.rpc("record_fie_recommendation_outcome", {
    p_recommendation_id: recId,
    p_observed_outcome: observed,
    ...(rating ? { p_rating: rating } : {}),
  });
  if (error) return rpcFail(error, "record_recommendation_outcome");
  refreshPages("/intelligence", `/intelligence/${recId}`);
  return ok("Outcome saved.");
}

export async function respondToIntelligenceEvent(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const eventId = id(form, "id");
  const response = oneOf(form, "response", ["useful", "not_useful", "done"] as const);
  if (!eventId || !response) return fail("Alert not found.");
  const { error } = await supabase.rpc("respond_to_intelligence_event", { p_event_id: eventId, p_response: response });
  if (error) return rpcFail(error, "respond_intelligence_event");
  refreshPages("/intelligence", "/", "/inbox");
  return ok("Thanks, saved.");
}
