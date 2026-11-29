// Kept out of the route file: Next.js route modules may only export handlers and route config.

/**
 * blocked: a guardrail changed the answer. fallback: the rule engine answered, or a provider that was
 * actually called failed before another one answered. completed: the first configured provider answered.
 * Providers with no key are not failures (audit 26 Nov: 0 of 17 Prod rows were "completed").
 */
export function classifyExecutionOutcome(result: {
  passedSafetyGuardrail: boolean;
  providerUsed: string;
  providerErrors: string[];
}): "blocked" | "fallback" | "completed" {
  if (!result.passedSafetyGuardrail) return "blocked";
  if (result.providerUsed === "rule-engine" || result.providerErrors.length > 0) return "fallback";
  return "completed";
}

type ProviderConfig = {
  providerOrder: readonly string[];
  anthropicApiKey?: string | null;
  geminiApiKey?: string | null;
  openaiApiKey?: string | null;
  claudeModels: readonly string[];
  primaryModel: string;
  fallbackModel: string;
};

/** The provider (and its first model) that would be called first: the first one in AI_PROVIDER_ORDER with a key. */
export function firstConfiguredProvider(c: ProviderConfig): {
  provider: "claude" | "gemini" | "openai" | "rule-engine";
  model: string;
} {
  for (const p of c.providerOrder) {
    if (p === "claude" && c.anthropicApiKey) return { provider: "claude", model: c.claudeModels[0] ?? "claude" };
    if (p === "gemini" && c.geminiApiKey) return { provider: "gemini", model: c.primaryModel };
    if (p === "openai" && c.openaiApiKey) return { provider: "openai", model: c.fallbackModel };
  }
  return { provider: "rule-engine", model: "rule-engine" };
}

/** Which provider a photo-diagnosis model id belongs to, from the same config ai-vision.ts used to call it. */
export function visionProviderForModel(c: ProviderConfig, model: string): "claude" | "gemini" | "openai" {
  if (c.claudeModels.includes(model)) return "claude";
  if (model === c.primaryModel) return "gemini";
  if (model === c.fallbackModel) return "openai";
  const lower = model.toLowerCase();
  if (lower.includes("claude")) return "claude";
  if (lower.includes("gemini")) return "gemini";
  return "openai";
}

/**
 * Photo diagnosis outcome, using the same words as the assistant. blocked: the chemical guardrail
 * replaced the answer with a safety notice. completed: the first configured provider's first model
 * answered. fallback: an earlier model in the order was tried and a later one answered. failed: nobody
 * answered (a guardrail evaluation error also comes back as a failure).
 */
export function classifyVisionOutcome(
  c: ProviderConfig,
  result: { ok: true; model: string; guardrailBlocked: boolean } | { ok: false },
): "blocked" | "completed" | "fallback" | "failed" {
  if (!result.ok) return "failed";
  if (result.guardrailBlocked) return "blocked";
  return result.model === firstConfiguredProvider(c).model ? "completed" : "fallback";
}
