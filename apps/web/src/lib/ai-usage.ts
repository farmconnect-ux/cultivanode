import "server-only";
import type { TokenUsage } from "@cultivanode/shared";
import { logger } from "@/lib/logger";
import { createServiceClient } from "@/lib/supabase/admin";

/**
 * PR-13: record the tokens an audited AI run used, keyed by its trace id. Staff see totals and the
 * estimated cost (once they enter a price) on the AI governance page. A failure never affects the
 * answer: it is logged and the route carries on.
 */
export type AiUsageInput = {
  traceId: string;
  surface: "assistant" | "photo_diagnosis";
  provider: "claude" | "gemini" | "openai" | "rule-engine";
  modelId: string;
  usage: TokenUsage | null;
  attempts: number;
};

export async function recordAiUsage(input: AiUsageInput): Promise<string | null> {
  const admin = createServiceClient();
  if (!admin) return null;
  try {
    const { data, error } = await admin.rpc("record_ai_usage", {
      p_trace_id: input.traceId,
      p_surface: input.surface,
      p_provider: input.provider,
      p_model_id: (input.modelId || input.provider).slice(0, 128),
      p_input_tokens: input.usage?.inputTokens ?? 0,
      p_output_tokens: input.usage?.outputTokens ?? 0,
      p_attempts: Math.min(Math.max(input.attempts, 1), 20),
    });
    if (error) {
      logger.warn("ai_usage_not_recorded", { traceId: input.traceId, code: error.code ?? "unknown" });
      return null;
    }
    return typeof data === "string" ? data : null;
  } catch {
    logger.warn("ai_usage_not_recorded", { traceId: input.traceId, code: "exception" });
    return null;
  }
}
