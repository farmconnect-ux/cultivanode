import { beforeEach, describe, expect, it, vi } from "vitest";

// PR-3 (audit 26 Nov, SC-01 / UI-AC-01): photo diagnosis must check consent before any image goes to a
// provider, and every provider attempt must write exactly one AI audit row with the right outcome.

const mocks = vi.hoisted(() => ({
  isOn: vi.fn(),
  diagnoseCropPhotos: vi.fn(),
  aiConfig: vi.fn(),
  recordAiAuditEvent: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@cultivanode/shared", () => ({
  getCropById: (id: string) => (id === "maize" ? { commonName: "Maize" } : undefined),
  authenticateStatelessRequest: vi.fn(),
}));
vi.mock("@/lib/flags", () => ({ isOn: mocks.isOn }));
vi.mock("@/lib/ai-vision", () => ({ diagnoseCropPhotos: mocks.diagnoseCropPhotos }));
vi.mock("@/lib/ai-config", () => ({ aiConfig: mocks.aiConfig }));
vi.mock("@/lib/ai-audit", () => ({ recordAiAuditEvent: mocks.recordAiAuditEvent }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: mocks.loggerError, info: vi.fn() } }));
vi.mock("@/lib/supabase/env", () => ({ supabaseEnv: () => ({ url: "http://localhost", key: "anon" }) }));

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { isVerifiedAiFarmCallerContext } from "@/lib/engines-api-helper";
import { analyseObservation } from "@/lib/scouting-photos";

const USER = { id: "11111111-1111-4111-8111-111111111111" } as User;
const FARM_ID = "22222222-2222-4222-8222-222222222222";
const CYCLE_ID = "33333333-3333-4333-8333-333333333333";
const OBS_ID = "44444444-4444-4444-8444-444444444444";
const IMAGES = [{ mime: "image/jpeg", base64: "aGVsbG8=" }];
const DIAGNOSIS = { summary: "Leaf blight", likely: [], checks: [], actions: [], urgent: false, see_expert_if: "", safety: [], unclear: false };

type State = {
  profile: Record<string, unknown> | null;
  farmVisible: boolean;
  consent: { granted: boolean } | null;
  observation: Record<string, unknown> | null;
};

function fakeDb(state: State) {
  const updates: Record<string, unknown>[] = [];
  const rowFor = (table: string) => {
    if (table === "crop_observations") return state.observation;
    if (table === "profiles") return state.profile;
    if (table === "farms") return state.farmVisible ? { id: FARM_ID } : null;
    if (table === "current_consents") return state.consent;
    return null;
  };
  const db = {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: rowFor(table), error: null }),
        update(values: Record<string, unknown>) {
          updates.push({ table, ...values });
          return { eq: async () => ({ error: null }) };
        },
      };
      return chain;
    },
    storage: { from: () => ({ download: async () => ({ data: null }) }) },
  };
  return { db: db as unknown as SupabaseClient, updates };
}

function goodState(): State {
  return {
    profile: { id: USER.id, suspended_at: null, deleted_at: null, deletion_status: null },
    farmVisible: true,
    consent: { granted: true },
    observation: {
      id: OBS_ID,
      category: "disease",
      title: "Brown spots",
      description: "On lower leaves",
      photo_urls: [],
      crop_cycles: { id: CYCLE_ID, crop_id: "maize", farm_id: FARM_ID, farms: { state: "Oyo" } },
    },
  };
}

describe("photo diagnosis consent and audit gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isOn.mockResolvedValue(true);
    mocks.aiConfig.mockResolvedValue({
      anthropicApiKey: "k",
      geminiApiKey: "k",
      openaiApiKey: "k",
      claudeModels: ["claude-sonnet-test", "claude-haiku-test"],
      primaryModel: "gemini-test",
      fallbackModel: "openai-test",
      providerOrder: ["gemini", "claude", "openai"],
    });
    mocks.diagnoseCropPhotos.mockResolvedValue({ ok: true, diagnosis: DIAGNOSIS, model: "gemini-test", guardrailBlocked: false });
    mocks.recordAiAuditEvent.mockResolvedValue({ ok: true, eventId: "e1", traceId: "t1" });
  });

  it("does nothing while ai_photo_diagnosis is off", async () => {
    mocks.isOn.mockResolvedValue(false);
    const { db } = fakeDb(goodState());
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("off");
    expect(mocks.diagnoseCropPhotos).not.toHaveBeenCalled();
    expect(mocks.recordAiAuditEvent).not.toHaveBeenCalled();
  });

  it("never calls a provider without ai_intelligence consent", async () => {
    const { db, updates } = fakeDb({ ...goodState(), consent: null });
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("no_consent");
    expect(mocks.diagnoseCropPhotos).not.toHaveBeenCalled();
    expect(mocks.recordAiAuditEvent).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("treats withdrawn consent as no consent", async () => {
    const { db } = fakeDb({ ...goodState(), consent: { granted: false } });
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("no_consent");
    expect(mocks.diagnoseCropPhotos).not.toHaveBeenCalled();
  });

  it("refuses a suspended account before any provider call", async () => {
    const { db } = fakeDb({ ...goodState(), profile: { id: USER.id, suspended_at: "2026-11-01T00:00:00Z", deleted_at: null, deletion_status: null } });
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("not_allowed");
    expect(mocks.diagnoseCropPhotos).not.toHaveBeenCalled();
  });

  it("refuses when the farm is not visible to the caller", async () => {
    const { db } = fakeDb({ ...goodState(), farmVisible: false });
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("not_found");
    expect(mocks.diagnoseCropPhotos).not.toHaveBeenCalled();
  });

  it("refuses an observation with no crop cycle (no farm to audit against)", async () => {
    const state = goodState();
    state.observation = { ...state.observation!, crop_cycles: null };
    const { db } = fakeDb(state);
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("not_found");
    expect(mocks.diagnoseCropPhotos).not.toHaveBeenCalled();
  });

  it("writes exactly one completed audit row on success and then saves the diagnosis", async () => {
    const { db, updates } = fakeDb(goodState());
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("done");
    expect(mocks.diagnoseCropPhotos).toHaveBeenCalledTimes(1);
    expect(mocks.recordAiAuditEvent).toHaveBeenCalledTimes(1);
    const [caller, event] = mocks.recordAiAuditEvent.mock.calls[0]!;
    expect(isVerifiedAiFarmCallerContext(caller)).toBe(true);
    expect(caller.farmId).toBe(FARM_ID);
    expect(caller.user.id).toBe(USER.id);
    expect(event).toMatchObject({
      provider: "gemini",
      modelId: "gemini-test",
      promptVersion: "photo-diagnosis-v1",
      executionOutcome: "completed",
      guardrailResult: { status: "passed", blocked: false },
      contextRefs: [
        { source: "crop_observations", record_id: OBS_ID },
        { source: "crop_cycles", record_id: CYCLE_ID },
      ],
    });
    // No image bytes or prompt text ever go into the audit row.
    expect(JSON.stringify(event)).not.toContain("aGVsbG8=");
    expect(JSON.stringify(event)).not.toContain("Brown spots");
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ table: "crop_observations", ai_model: "gemini-test" });
  });

  it("audits a later provider answering as fallback, attributed to that provider", async () => {
    mocks.diagnoseCropPhotos.mockResolvedValue({ ok: true, diagnosis: DIAGNOSIS, model: "claude-haiku-test", guardrailBlocked: false });
    const { db } = fakeDb(goodState());
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("done");
    expect(mocks.recordAiAuditEvent.mock.calls[0]![1]).toMatchObject({ provider: "claude", modelId: "claude-haiku-test", executionOutcome: "fallback" });
  });

  it("audits a guardrail-replaced answer as blocked", async () => {
    mocks.diagnoseCropPhotos.mockResolvedValue({ ok: true, diagnosis: DIAGNOSIS, model: "gemini-test", guardrailBlocked: true });
    const { db } = fakeDb(goodState());
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("done");
    expect(mocks.recordAiAuditEvent.mock.calls[0]![1]).toMatchObject({
      executionOutcome: "blocked",
      guardrailResult: { status: "blocked", rule_ids: ["nafdac_chemical_guardrail"], reason_codes: ["prohibited_chemical"], blocked: true },
    });
  });

  it("audits a run where every provider failed as failed, attributed to the first configured provider", async () => {
    mocks.diagnoseCropPhotos.mockResolvedValue({ ok: false, error: "failed" });
    const { db, updates } = fakeDb(goodState());
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("failed");
    expect(mocks.recordAiAuditEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordAiAuditEvent.mock.calls[0]![1]).toMatchObject({
      provider: "gemini",
      modelId: "gemini-test",
      executionOutcome: "failed",
      guardrailResult: { status: "error", reason_codes: ["provider_execution_failed"] },
    });
    expect(updates).toEqual([]);
  });

  it("writes no audit row when no provider has a key (nothing was sent)", async () => {
    mocks.diagnoseCropPhotos.mockResolvedValue({ ok: false, error: "not_configured" });
    const { db } = fakeDb(goodState());
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("not_configured");
    expect(mocks.recordAiAuditEvent).not.toHaveBeenCalled();
  });

  it("fails closed: the diagnosis is not saved or shown when the audit write fails", async () => {
    mocks.recordAiAuditEvent.mockResolvedValue({ ok: false, code: "persistence_failed", error: "x" });
    const { db, updates } = fakeDb(goodState());
    expect(await analyseObservation(db, USER, OBS_ID, "en", IMAGES)).toBe("failed");
    expect(updates).toEqual([]);
    expect(mocks.loggerError).toHaveBeenCalledWith("photo_diagnosis_audit_failed", expect.objectContaining({ code: "persistence_failed" }));
  });
});
