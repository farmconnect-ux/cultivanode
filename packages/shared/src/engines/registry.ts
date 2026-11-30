/**
 * Deterministic engine registry (blueprint BP-3, RSN-AC-01, RSN-AC-03).
 *
 * Every calculator whose numbers can reach a farmer is listed here with a version and an approval
 * state. The same rows are seeded in `public.fie_engines` (migration 20261130000500), and a test keeps
 * the two in step. Only an `approved` engine may record an `ok` run with numbers; the database refuses
 * anything else. Each engine's result is reduced to one union before it is recorded.
 */
import type { FertiliserRecommendationResult, SprayPlan } from './inputs/types';

export type EngineApprovalState = 'approved' | 'provisional' | 'retired';

export interface RegisteredEngine {
  key: string;
  version: string;
  approval: EngineApprovalState;
  title: string;
}

export const ENGINE_REGISTRY = {
  spray_plan_farmer_dose: {
    key: 'spray_plan_farmer_dose',
    version: '1.0.0',
    approval: 'approved',
    title: "Spray planner (farmer's own label dose)",
  },
  fertiliser_recommendation: {
    key: 'fertiliser_recommendation',
    version: '2.0.0',
    approval: 'provisional',
    title: 'Fertiliser recommendation',
  },
} as const satisfies Record<string, RegisteredEngine>;

export type EngineKey = keyof typeof ENGINE_REGISTRY;

export type EngineRunStatus = 'ok' | 'insufficient_evidence' | 'refused' | 'invalid_input';

/** The one shape every engine result is reduced to before it is recorded. */
export type EngineRunResult =
  | { status: 'ok'; outputs: Record<string, number | string | null>; reasonCodes: string[]; protocolVersion?: string | null }
  | { status: Exclude<EngineRunStatus, 'ok'>; outputs: Record<string, never>; reasonCodes: string[]; protocolVersion?: string | null };

const REASON = /^[a-z][a-z0-9_]{1,63}$/;

export function normaliseReasonCode(code: string): string {
  const c = code.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
  return REASON.test(c) ? c : 'unspecified';
}

/** Whether an engine may produce numbers. Unknown engines may not. */
export function engineMayProduceNumbers(key: string): boolean {
  const e = (ENGINE_REGISTRY as Record<string, RegisteredEngine>)[key];
  return !!e && e.approval === 'approved';
}

/** Reduce a spray plan to a run result. A plan without the farmer's dose has no numbers. */
export function sprayPlanRunResult(plan: SprayPlan): EngineRunResult {
  if (plan.doseStatus !== 'farmer_supplied') {
    return { status: 'insufficient_evidence', outputs: {}, reasonCodes: ['farmer_dose_required'] };
  }
  return {
    status: 'ok',
    reasonCodes: [],
    outputs: {
      ratePerHa: plan.doseSource?.ratePerHa ?? null,
      unit: plan.doseSource?.unit ?? null,
      totalChemicalRequiredLitersOrKg: plan.totalChemicalRequiredLitersOrKg,
      totalWaterVolumeLiters: plan.totalWaterVolumeLiters,
      knapsackTanksCount: plan.knapsackTanksCount,
      dosePerTankMlOrGrams: plan.dosePerTankMlOrGrams,
      earliestSafeHarvestDate: plan.earliestSafeHarvestDate,
      reEntryIntervalHours: plan.reEntryIntervalHours,
    },
  };
}

/** A prohibited product or invalid input stops the planner before any number is worked out. */
export function sprayRefusalRunResult(message: string): EngineRunResult {
  const prohibited = /prohibit|banned|critical chemical safety/i.test(message);
  return { status: prohibited ? 'refused' : 'invalid_input', outputs: {}, reasonCodes: [prohibited ? 'prohibited_product' : 'invalid_input'] };
}

/** Reduce a fertiliser result to a run result. */
export function fertiliserRunResult(result: FertiliserRecommendationResult): EngineRunResult {
  if (result.ok) {
    const r = result.recommendation as unknown as Record<string, unknown>;
    const outputs: Record<string, number | string | null> = {};
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === 'number' || typeof v === 'string' || v === null) outputs[k] = v;
    }
    return { status: 'ok', outputs, reasonCodes: [], protocolVersion: result.protocol?.protocolVersion ?? null };
  }
  return {
    status: result.status === 'invalid_input' ? 'invalid_input' : 'insufficient_evidence',
    outputs: {},
    reasonCodes: [normaliseReasonCode(result.reasonCode || result.status)],
  };
}
