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

// PR-13: staff enter the provider's published price so the usage summary can estimate cost.
// admin_set_ai_model_price checks ai.manage itself. Prices are append-only; a new entry replaces the old.
export async function setAiModelPrice(_prev: AdminResult | null, form: FormData): Promise<AdminResult> {
  const at = Date.now();
  const provider = String(form.get("provider") ?? "");
  const model = String(form.get("model_id") ?? "").trim();
  const rawIn = String(form.get("input_price") ?? "");
  const rawOut = String(form.get("output_price") ?? "");
  const input = Number(rawIn);
  const output = Number(rawOut);
  if (!["claude", "gemini", "openai"].includes(provider) || !model || model.length > 128) {
    return { ok: false, message: "Choose a provider and enter the model id exactly as it appears in the usage table.", at };
  }
  if (rawIn === "" || rawOut === "" || !(input >= 0 && input <= 10000) || !(output >= 0 && output <= 10000)) {
    return { ok: false, message: "Enter both prices in US dollars per million tokens.", at };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_ai_model_price", {
    p_provider: provider,
    p_model_id: model,
    p_input_usd_per_million: input,
    p_output_usd_per_million: output,
  });
  if (!error) {
    refresh();
    return { ok: true, message: `Saved the price for ${model}. Costs from now on use it.`, at };
  }
  if (error.code === "42501") return { ok: false, message: "You need the ai.manage permission (super admin) to set prices.", at };
  if (error.code === "22023") return { ok: false, message: error.message, at };
  logger.error("admin_set_ai_price_failed", { code: error.code });
  return { ok: false, message: "Something went wrong. Nothing was saved.", at };
}
