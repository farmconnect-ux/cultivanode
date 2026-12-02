import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit PR-7: the registered assistant prompt text is pinned to its version. If this fails because you
// changed the assistant instructions, bump ASSISTANT_PROMPT_VERSION in packages/shared prompt-builder.ts,
// update the pinned hash here, then register the new version in Admin -> AI governance.

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), createServiceClient: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient: mocks.createServiceClient }));

import { ASSISTANT_PROMPT_VERSION } from "@cultivanode/shared";
import {
  ASSISTANT_PROMPT_SHA256,
  resetPromptVersionCacheForTests,
  resolveAssistantPromptVersionId,
} from "@/lib/ai-prompt-registry";

const PINNED = { version: "assistant-v2", sha256: "291b40b88eabc76470843c76f0d4268f2348262e9a274929fedb085ab5a62fb0" };
const VERSION_ID = "55555555-5555-4555-8555-555555555555";

describe("assistant prompt version", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetPromptVersionCacheForTests();
    mocks.createServiceClient.mockReturnValue({ rpc: mocks.rpc });
  });

  it("pins the registered content hash to the version", () => {
    expect({ version: ASSISTANT_PROMPT_VERSION, sha256: ASSISTANT_PROMPT_SHA256 }).toEqual(PINNED);
  });

  it("resolves the registered version by key, version and content hash, and caches it", async () => {
    mocks.rpc.mockResolvedValue({ data: VERSION_ID, error: null });
    expect(await resolveAssistantPromptVersionId(1_000)).toBe(VERSION_ID);
    expect(await resolveAssistantPromptVersionId(2_000)).toBe(VERSION_ID);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("resolve_ai_prompt_version_id", {
      p_prompt_key: "assistant",
      p_version: "assistant-v2",
      p_content_sha256: PINNED.sha256,
    });
  });

  it("returns null while the version is not registered, and checks again after a minute", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect(await resolveAssistantPromptVersionId(1_000)).toBeNull();
    expect(await resolveAssistantPromptVersionId(30_000)).toBeNull();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    mocks.rpc.mockResolvedValue({ data: VERSION_ID, error: null });
    expect(await resolveAssistantPromptVersionId(62_000)).toBe(VERSION_ID);
  });

  it("never blocks an answer: a lookup error or missing service key gives null", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PGRST000" } });
    expect(await resolveAssistantPromptVersionId(1_000)).toBeNull();
    mocks.rpc.mockRejectedValue(new Error("network"));
    expect(await resolveAssistantPromptVersionId(2_000)).toBeNull();
    mocks.createServiceClient.mockReturnValue(null);
    expect(await resolveAssistantPromptVersionId(3_000)).toBeNull();
  });
});
