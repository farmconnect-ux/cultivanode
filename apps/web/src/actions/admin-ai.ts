"use server";

import { refresh } from "next/cache";
import { ASSISTANT_PROMPT_KEY, ASSISTANT_PROMPT_VERSION } from "@cultivanode/shared";
import type { AdminResult } from "@/actions/admin-console";
import { ASSISTANT_PROMPT_CONTENT, ASSISTANT_PROMPT_SHA256 } from "@/lib/ai-prompt-registry";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

// Audit PR-7: registers the assistant's prompt text, exactly as the code runs it, as a prompt version.
// create_ai_prompt_version checks ai.manage itself, so a forged post from anyone else fails there.
// The text and version come from the code, never from the form.
export async function registerAssistantPrompt(): Promise<AdminResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_ai_prompt_version", {
    p_prompt_key: ASSISTANT_PROMPT_KEY,
    p_version: ASSISTANT_PROMPT_VERSION,
    p_content: ASSISTANT_PROMPT_CONTENT,
    p_metadata: { source: "code", content_sha256: ASSISTANT_PROMPT_SHA256 },
  });
  const at = Date.now();
  if (!error) {
    refresh();
    return { ok: true, message: `Registered ${ASSISTANT_PROMPT_VERSION}. New assistant audit rows link to it within 10 minutes.`, at };
  }
  if (error.code === "23505") return { ok: false, message: `${ASSISTANT_PROMPT_VERSION} is already registered.`, at };
  if (error.code === "42501") return { ok: false, message: "You need the ai.manage permission (super admin) to register a prompt.", at };
  logger.error("admin_register_prompt_failed", { code: error.code });
  return { ok: false, message: "Something went wrong. Nothing was registered.", at };
}
