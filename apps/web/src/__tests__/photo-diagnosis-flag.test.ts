import { beforeEach, describe, expect, it, vi } from "vitest";

// Fix 1 (2 Dec): the ai_photo_diagnosis switch must be enforced on the server. With the switch off,
// a photo sent to the assistant (from the page or by calling the API directly) is refused with 403,
// never reaches an AI provider, and writes exactly one `blocked` audit row. With the switch on, the
// photo goes through as before.

const mocks = vi.hoisted(() => ({
  isOn: vi.fn(),
  authorizeAiFarmRequest: vi.fn(),
  authorizeAiFarmClient: vi.fn(),
  verifyActiveAccount: vi.fn(),
  verifyAiIntelligenceConsent: vi.fn(),
  getLiveFarmContextSnapshot: vi.fn(),
  askGroundedAiAssistant: vi.fn(),
  diagnoseCropPhotos: vi.fn(),
  recordAiAuditEvent: vi.fn(),
  createServerClient: vi.fn(),
  createSupabaseJs: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@cultivanode/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@cultivanode/shared")>();
  return { ...actual, askGroundedAiAssistant: mocks.askGroundedAiAssistant };
});
vi.mock("@/lib/flags", () => ({ isOn: mocks.isOn }));
vi.mock("@/lib/engines-api-helper", () => ({
  authorizeAiFarmRequest: mocks.authorizeAiFarmRequest,
  authorizeAiFarmClient: mocks.authorizeAiFarmClient,
  verifyActiveAccount: mocks.verifyActiveAccount,
  verifyAiIntelligenceConsent: mocks.verifyAiIntelligenceConsent,
}));
vi.mock("@/lib/farm-context/live-farm-context.service", () => ({
  getLiveFarmContextSnapshot: mocks.getLiveFarmContextSnapshot,
}));
vi.mock("@/lib/ai-audit", () => ({ recordAiAuditEvent: mocks.recordAiAuditEvent }));
vi.mock("@/lib/ai-vision", () => ({ diagnoseCropPhotos: mocks.diagnoseCropPhotos }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createServerClient }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createSupabaseJs }));
vi.mock("@/lib/supabase/env", () => ({ supabaseEnv: () => ({ url: "https://example.supabase.co", key: "anon-key" }) }));

import { POST as assistantPOST } from "@/app/api/ai/assistant/route";
import { POST as scoutingPOST } from "@/app/api/scouting/analyse/route";
import { analyseObservation } from "@/lib/scouting-photos";
import { PHOTO_DIAGNOSIS_OFF_CODE } from "@/lib/photo-diagnosis-gate";
import type { SupabaseClient, User } from "@supabase/supabase-js";

const FARM_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const TRACE_ID = "33333333-3333-4333-8333-333333333333";
const OBS_ID = "44444444-4444-4444-8444-444444444444";
const CYCLE_ID = "55555555-5555-4555-8555-555555555555";
const PHOTO = { imageBase64: "aGVsbG8=", imageMimeType: "image/jpeg" as const };

const CALLER = {
  user: { id: USER_ID },
  farmId: FARM_ID,
  client: {},
  verifiedAt: "2026-12-02T08:00:00Z",
  accountActive: true,
  aiConsentGranted: true,
};

function req(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
    body: JSON.stringify(body),
  });
}

const askAssistant = (body: unknown) => assistantPOST(req("http://localhost/api/ai/assistant", body));

function blockedPhotoAudits() {
  return mocks.recordAiAuditEvent.mock.calls.filter(
    ([, ev]) => ev.executionOutcome === "blocked" && ev.guardrailResult?.rule_ids?.includes("photo_diagnosis_flag"),
  );
}

/** A scouting observation visible to the farmer, with one photo already stored. */
function scoutingDb() {
  const row = {
    id: OBS_ID,
    category: "disease",
    title: "Brown spots",
    description: "On lower leaves",
    photo_urls: [`${USER_ID}/${OBS_ID}/1.jpg`],
    crop_cycles: { id: CYCLE_ID, crop_id: "maize", farm_id: FARM_ID, farms: { state: "Oyo" } },
  };
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: row, error: null }),
    update: () => ({ eq: async () => ({ error: null }) }),
  };
  return {
    from: () => chain,
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
    storage: { from: () => ({ download: async () => ({ data: null }) }) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createSupabaseJs.mockReturnValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER_ID } } })) },
  });
  mocks.createServerClient.mockResolvedValue({ auth: { getUser: vi.fn(async () => ({ data: { user: null } })) } });
  mocks.verifyActiveAccount.mockResolvedValue({ ok: true });
  mocks.verifyAiIntelligenceConsent.mockResolvedValue({ ok: true });
  mocks.authorizeAiFarmRequest.mockResolvedValue({ authorized: true, caller: CALLER });
  mocks.authorizeAiFarmClient.mockResolvedValue({ authorized: true, caller: CALLER });
  mocks.getLiveFarmContextSnapshot.mockResolvedValue({
    farmId: FARM_ID,
    farmZone: "derived_savanna",
    domains: { crop_identity_variety_and_stage: { data: { activeCycles: [] } } },
    auditContextRefs: [{ source: "farms", record_id: FARM_ID, observed_at: "2026-12-02T08:00:00Z" }],
  });
  mocks.askGroundedAiAssistant.mockResolvedValue({
    answer: "Looks like leaf blight.",
    providerUsed: "gemini",
    modelUsed: "gemini-test",
    passedSafetyGuardrail: true,
    providerErrors: [],
  });
  mocks.recordAiAuditEvent.mockResolvedValue({ ok: true, eventId: "e1", traceId: TRACE_ID });
});

describe("assistant API: ai_photo_diagnosis switch", () => {
  it("refuses a photo with 403 while the switch is off, without calling any provider", async () => {
    mocks.isOn.mockResolvedValue(false);
    const res = await askAssistant({ traceId: TRACE_ID, query: "What is this?", ...PHOTO, context: { farmId: FARM_ID } });
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe(PHOTO_DIAGNOSIS_OFF_CODE);
    expect(json.error).toMatch(/switched off/i);
    expect(mocks.askGroundedAiAssistant).not.toHaveBeenCalled();
    expect(mocks.getLiveFarmContextSnapshot).not.toHaveBeenCalled();
  });

  it("writes exactly one blocked audit row for the refused photo", async () => {
    mocks.isOn.mockResolvedValue(false);
    await askAssistant({ traceId: TRACE_ID, ...PHOTO, context: { farmId: FARM_ID } });
    expect(mocks.recordAiAuditEvent).toHaveBeenCalledTimes(1);
    expect(blockedPhotoAudits()).toHaveLength(1);
    const [caller, ev] = mocks.recordAiAuditEvent.mock.calls[0]!;
    expect(caller).toMatchObject({ farmId: FARM_ID });
    expect(ev).toMatchObject({
      traceId: TRACE_ID,
      provider: "rule-engine",
      guardrailResult: { status: "blocked", reason_codes: ["photo_diagnosis_disabled"], blocked: true },
      contextRefs: [{ source: "farms", record_id: FARM_ID }],
    });
  });

  it("refuses a photo sent without a farm while the switch is off", async () => {
    mocks.isOn.mockResolvedValue(false);
    const res = await askAssistant({ query: "What is this?", ...PHOTO });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe(PHOTO_DIAGNOSIS_OFF_CODE);
    expect(mocks.askGroundedAiAssistant).not.toHaveBeenCalled();
  });

  it("still answers text questions while the switch is off", async () => {
    mocks.isOn.mockResolvedValue(false);
    const res = await askAssistant({ traceId: TRACE_ID, query: "When should I weed?", context: { farmId: FARM_ID } });
    expect(res.status).toBe(200);
    expect(mocks.askGroundedAiAssistant).toHaveBeenCalledTimes(1);
    expect(blockedPhotoAudits()).toHaveLength(0);
  });

  it("passes the photo to the assistant while the switch is on", async () => {
    mocks.isOn.mockImplementation(async (key: string) => key === "ai_photo_diagnosis");
    const res = await askAssistant({ traceId: TRACE_ID, query: "What is this?", ...PHOTO, context: { farmId: FARM_ID } });
    expect(res.status).toBe(200);
    expect(mocks.askGroundedAiAssistant).toHaveBeenCalledWith(
      expect.objectContaining({ imageBase64: PHOTO.imageBase64, imageMimeType: "image/jpeg" }),
    );
    expect(blockedPhotoAudits()).toHaveLength(0);
  });
});

describe("scouting photo analysis: ai_photo_diagnosis switch", () => {
  const user = { id: USER_ID } as User;

  it("a direct API call is refused with 403 and one blocked audit row while the switch is off", async () => {
    mocks.isOn.mockResolvedValue(false);
    mocks.createSupabaseJs.mockReturnValue(scoutingDb());
    const res = await scoutingPOST(req("http://localhost/api/scouting/analyse", { observation_id: OBS_ID }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json).toMatchObject({ outcome: "off", code: PHOTO_DIAGNOSIS_OFF_CODE });
    expect(mocks.diagnoseCropPhotos).not.toHaveBeenCalled();
    expect(blockedPhotoAudits()).toHaveLength(1);
    expect(mocks.recordAiAuditEvent.mock.calls[0]![1].contextRefs).toEqual([
      { source: "crop_observations", record_id: OBS_ID },
      { source: "crop_cycles", record_id: CYCLE_ID },
    ]);
  });

  it("saving photos with the switch off stays silent: no provider call and no audit row", async () => {
    mocks.isOn.mockResolvedValue(false);
    const db = scoutingDb() as unknown as SupabaseClient;
    expect(await analyseObservation(db, user, OBS_ID, "en", [{ mime: "image/jpeg", base64: "aGVsbG8=" }])).toBe("off");
    expect(mocks.diagnoseCropPhotos).not.toHaveBeenCalled();
    expect(mocks.recordAiAuditEvent).not.toHaveBeenCalled();
  });

  it("does not audit a refusal for a caller who fails the farm check", async () => {
    mocks.isOn.mockResolvedValue(false);
    mocks.authorizeAiFarmClient.mockResolvedValue({ authorized: false, reason: "farm_not_visible" });
    const db = scoutingDb() as unknown as SupabaseClient;
    expect(await analyseObservation(db, user, OBS_ID, "en", undefined, { auditRefusal: true })).toBe("off");
    expect(mocks.recordAiAuditEvent).not.toHaveBeenCalled();
  });

  it("sends the photos while the switch is on", async () => {
    mocks.isOn.mockResolvedValue(true);
    mocks.diagnoseCropPhotos.mockResolvedValue({ ok: false, error: "not_configured" });
    const db = scoutingDb() as unknown as SupabaseClient;
    const images = [{ mime: "image/jpeg", base64: "aGVsbG8=" }];
    expect(await analyseObservation(db, user, OBS_ID, "en", images, { auditRefusal: true })).toBe("not_configured");
    expect(mocks.diagnoseCropPhotos).toHaveBeenCalledWith(images, expect.anything());
    expect(blockedPhotoAudits()).toHaveLength(0);
  });
});
