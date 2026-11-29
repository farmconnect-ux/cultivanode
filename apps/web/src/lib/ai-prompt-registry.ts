import "server-only";
import { createHash } from "node:crypto";
import {
  ASSISTANT_PROMPT_KEY,
  ASSISTANT_PROMPT_VERSION,
  assistantPromptRegistrationContent,
} from "@cultivanode/shared";
import { logger } from "@/lib/logger";
import { createServiceClient } from "@/lib/supabase/admin";

/**
 * Audit PR-7: links each assistant audit row to the registered prompt version whose text matches the
 * code exactly (by sha256). Until a staff member registers the version in Admin -> AI governance, or if
 * the running text differs from what was registered, this returns null and the audit row keeps only the
 * version label. A lookup failure never blocks an answer: prompt_version_id is optional by design.
 */
export const ASSISTANT_PROMPT_CONTENT = assistantPromptRegistrationContent();
export const ASSISTANT_PROMPT_SHA256 = createHash("sha256").update(ASSISTANT_PROMPT_CONTENT, "utf8").digest("hex");

const FOUND_TTL_MS = 10 * 60 * 1000;
const MISSING_TTL_MS = 60 * 1000;

let cache: { id: string | null; until: number } | null = null;

export async function resolveAssistantPromptVersionId(now: number = Date.now()): Promise<string | null> {
  if (cache && cache.until > now) return cache.id;
  const admin = createServiceClient();
  if (!admin) return null;
  try {
    const { data, error } = await admin.rpc("resolve_ai_prompt_version_id", {
      p_prompt_key: ASSISTANT_PROMPT_KEY,
      p_version: ASSISTANT_PROMPT_VERSION,
      p_content_sha256: ASSISTANT_PROMPT_SHA256,
    });
    if (error) {
      logger.warn("ai_prompt_version_lookup_failed", { code: error.code ?? "unknown" });
      return null;
    }
    const id = typeof data === "string" && data ? data : null;
    cache = { id, until: now + (id ? FOUND_TTL_MS : MISSING_TTL_MS) };
    return id;
  } catch {
    logger.warn("ai_prompt_version_lookup_failed", { code: "exception" });
    return null;
  }
}

/** Test hook. */
export function resetPromptVersionCacheForTests(): void {
  cache = null;
}
