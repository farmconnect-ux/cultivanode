import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ENGINE_REGISTRY, type EngineKey, type EngineRunResult } from "@cultivanode/shared";

export interface RecordedRun {
  calculationRunId: string;
  inputHash: string;
}

export interface RecordRunOptions {
  farmId?: string | null;
  traceId?: string | null;
}

/**
 * Records one deterministic engine run in `fie_calculation_runs` with the caller's own session
 * (RSN-AC-01). The database computes the input hash, checks the engine version is registered, and
 * refuses an `ok` run from an engine that is not approved. Returns null when it could not record;
 * callers must then not show the run's numbers.
 */
export async function recordEngineRun(
  client: SupabaseClient,
  engine: EngineKey,
  inputs: Record<string, unknown>,
  result: EngineRunResult,
  options: RecordRunOptions = {},
): Promise<RecordedRun | null> {
  const e = ENGINE_REGISTRY[engine];
  let data: unknown;
  let error: { code?: string } | null;
  try {
    ({ data, error } = await client.rpc("record_fie_calculation_run", {
    p_engine_key: e.key,
    p_engine_version: e.version,
    p_inputs: JSON.parse(JSON.stringify(inputs)),
    p_result_status: result.status,
    p_outputs: result.status === "ok" ? result.outputs : {},
    p_reason_codes: result.reasonCodes,
    p_farm_id: options.farmId ?? undefined,
    p_trace_id: options.traceId ?? undefined,
    p_protocol_version: result.protocolVersion ?? undefined,
    }));
  } catch {
    error = { code: "client_error" };
  }
  if (error || !data) {
    console.error("[fie-engine-runs] could not record run", { engine: e.key, code: error?.code });
    return null;
  }
  const row = data as { calculation_run_id?: string; input_hash?: string };
  if (!row.calculation_run_id || !row.input_hash) return null;
  return { calculationRunId: row.calculation_run_id, inputHash: row.input_hash };
}
