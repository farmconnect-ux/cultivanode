"use server";
// PR-11 (Engine 7): the farmer turns advice into an action, approves or rejects it, undoes it, and the
// farm owner or manager sets the farm's autonomy policy. Every call is an RPC that checks permissions,
// the autonomy policy and the caps in the database. Model output never reaches these actions.
import type { FormResult } from "@/components/live/action-form";
import { actor, date, dbFail, fail, id, num, ok, oneOf, optText, refreshPages, text } from "@/lib/account/act";
import { ACTION_PRIORITIES, AUTONOMY_LEVELS } from "@/lib/fie-actions";

type R = Promise<FormResult>;

/** Pass through the sentences the RPCs write for the farmer (validation, missing rows, policy refusals). */
function rpcFail(error: { code?: string; message?: string } | null, op: string): FormResult {
  const m = error?.message ?? "";
  if ((error?.code === "22023" || error?.code === "P0002") && m && m.length <= 200) return fail(m);
  if (error?.code === "42501" && /^(This farm allows drafts only|Only the farm owner)/.test(m)) return fail(m);
  return dbFail(error, op);
}

export async function proposeFarmTask(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const farmId = id(form, "farm_id");
  const recId = id(form, "recommendation_id");
  const title = text(form, "title", 160);
  const due = date(form, "due_date");
  const priority = oneOf(form, "priority", ACTION_PRIORITIES, "medium");
  if (!farmId || title.length < 2 || !due) return fail("Give the task a title and a due date.");
  const { data, error } = await supabase.rpc("propose_fie_action", {
    p_farm_id: farmId,
    p_action_type: "create_farm_task",
    p_payload: { title, due_date: due, priority, description: optText(form, "description", 2000) },
    ...(recId ? { p_recommendation_id: recId } : {}),
  });
  if (error) return rpcFail(error, "propose_fie_action");
  refreshPages("/intelligence", recId ? `/intelligence/${recId}` : "/intelligence", "/tasks");
  const status = (data as { status?: string } | null)?.status;
  return ok(status === "executed" ? "Task created. Your farm's policy allows this without a separate approval." : "Task proposed. Approve it to create it.");
}

/** Gap 3: save the farm's restock lines as a draft replenishment list (Level 2). Nothing is posted or ordered. */
export async function draftReplenishmentList(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const farmId = id(form, "farm_id");
  if (!farmId) return fail("Choose a farm.");
  const { data, error } = await supabase.rpc("draft_replenishment_list" as never, { p_farm_id: farmId } as never);
  if (error) {
    const m = (error as { code?: string; message?: string }).message ?? "";
    if ((error as { code?: string }).code === "42501" && /^This farm is set to tell you only/.test(m)) return fail(m);
    return rpcFail(error, "draft_replenishment_list");
  }
  refreshPages("/intelligence", "/inventory");
  return (data as { status?: string } | null)?.status === "nothing_to_restock"
    ? ok("Nothing to add: no seed, feed, fuel or other line is at or below its reorder level.")
    : ok("Draft list saved under Actions waiting on the farm intelligence page. Nothing was ordered.");
}

export async function approveAction(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const proposalId = id(form, "id");
  const recId = id(form, "recommendation_id");
  if (!proposalId) return fail("Action not found.");
  // One key per proposal: a double tap or a replay returns the first execution and never runs twice.
  const { data, error } = await supabase.rpc("approve_fie_action", { p_proposal_id: proposalId, p_idempotency_key: `approve:${proposalId}` });
  if (error) return rpcFail(error, "approve_fie_action");
  refreshPages("/intelligence", recId ? `/intelligence/${recId}` : "/intelligence", "/tasks");
  const status = (data as { status?: string } | null)?.status;
  return status === "expired" ? fail("This action has expired.") : ok("Approved. The task is on your task list.");
}

export async function rejectAction(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const proposalId = id(form, "id");
  const recId = id(form, "recommendation_id");
  if (!proposalId) return fail("Action not found.");
  const reason = optText(form, "reason", 1000);
  const { error } = await supabase.rpc("reject_fie_action", { p_proposal_id: proposalId, ...(reason ? { p_reason: reason } : {}) });
  if (error) return rpcFail(error, "reject_fie_action");
  refreshPages("/intelligence", recId ? `/intelligence/${recId}` : "/intelligence");
  return ok("Rejected.");
}

export async function undoAction(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const proposalId = id(form, "id");
  const recId = id(form, "recommendation_id");
  if (!proposalId) return fail("Action not found.");
  const { error } = await supabase.rpc("undo_fie_action", { p_proposal_id: proposalId });
  if (error) return rpcFail(error, "undo_fie_action");
  refreshPages("/intelligence", recId ? `/intelligence/${recId}` : "/intelligence", "/tasks");
  return ok("Undone. The task was cancelled.");
}

export async function setAutonomyPolicy(_: FormResult, form: FormData): R {
  const { supabase } = await actor(form);
  const farmId = id(form, "farm_id");
  const actionType = text(form, "action_type", 40);
  const level = oneOf(form, "max_level", AUTONOMY_LEVELS);
  if (!farmId || !/^[a-z][a-z_]{2,40}$/.test(actionType) || !level) return fail("Choose a level.");
  const cap = num(form, "frequency_cap");
  const { error } = await supabase.rpc("set_fie_autonomy_policy", {
    p_farm_id: farmId,
    p_action_type: actionType,
    p_max_level: Number(level),
    ...(cap !== null ? { p_frequency_cap: Math.round(cap) } : {}),
  });
  if (error) return rpcFail(error, "set_fie_autonomy_policy");
  refreshPages("/intelligence/autonomy", "/intelligence");
  return ok("Saved.");
}
